const express = require('express');
const crypto  = require('crypto');
const pool    = require('../config/db');
const bcrypt  = require('bcryptjs');
const { auth, requireRole } = require('../middleware/auth');
const { notifyUserApproved } = require('../utils/accountNotifications');
const {
  TEAM_TYPES,
  ensureTeamsSchema,
  rolesForType,
  isValidTeamType,
  syncOpenJobsForTeam,
  syncOpenJobsForUserTeamChange,
} = require('../utils/teamsSchema');

const router = express.Router();
const ADMIN_ROLES = ['super_admin', 'admin'];

function requesterIsSuperAdmin(reqUser) {
  if (!reqUser) return false;
  const roles = Array.isArray(reqUser.roles) ? reqUser.roles : [reqUser.role];
  return reqUser.role === 'super_admin' || roles.includes('super_admin');
}

function generateRosterUsername() {
  return `tech_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

function userHasAnyRole(userRow, allowedRoles) {
  if (!userRow || !allowedRoles?.length) return false;
  const roles = new Set([userRow.role, ...(userRow.extra_roles || [])].filter(Boolean));
  return allowedRoles.some((r) => roles.has(r));
}

async function loadUserWithRoles(conn, userId) {
  const [[u]] = await conn.query(
    `SELECT u.id, u.username, u.full_name, u.role, u.status, u.team_id, u.allow_late_time,
            GROUP_CONCAT(ur.role) AS roles_csv
     FROM users u
     LEFT JOIN user_roles ur ON ur.user_id = u.id
     WHERE u.id = ?
     GROUP BY u.id, u.username, u.full_name, u.role, u.status, u.team_id, u.allow_late_time`,
    [userId]
  );
  if (!u) return null;
  return {
    ...u,
    extra_roles: u.roles_csv ? u.roles_csv.split(',').filter(Boolean) : [],
  };
}

async function syncTeamMembers(conn, teamId, leaderUserId, memberIds = []) {
  const ids = new Set((memberIds || []).map((id) => Number(id)).filter(Boolean));
  if (leaderUserId) ids.add(Number(leaderUserId));

  // Clear leadership on other teams if this leader moves here
  if (leaderUserId) {
    await conn.query(
      'UPDATE teams SET leader_user_id = NULL WHERE leader_user_id = ? AND id <> ?',
      [leaderUserId, teamId]
    );
  }

  // Assign members to this team
  const idList = [...ids];
  if (idList.length) {
    await conn.query(
      `UPDATE users SET team_id = ? WHERE id IN (${idList.map(() => '?').join(',')})`,
      [teamId, ...idList]
    );
  }

  // Remove users who were on this team but not in the new member set
  if (idList.length) {
    await conn.query(
      `UPDATE users SET team_id = NULL
       WHERE team_id = ? AND id NOT IN (${idList.map(() => '?').join(',')})`,
      [teamId, ...idList]
    );
  } else {
    await conn.query('UPDATE users SET team_id = NULL WHERE team_id = ?', [teamId]);
  }
}

// ── GET /api/users — List all users (admin only) ───────────
router.get('/', auth, requireRole(ADMIN_ROLES), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT u.id, u.username, u.full_name, u.role, u.status,
              u.team_id, t.team_name, u.profile_image, u.created_at, u.allow_late_time,
              u.last_active,
              (CASE WHEN u.last_active >= NOW() - INTERVAL 15 MINUTE THEN 1 ELSE 0 END) AS is_online,
              GROUP_CONCAT(ur.role ORDER BY ur.role SEPARATOR ',') AS roles_csv
       FROM users u
       LEFT JOIN teams t      ON t.id = u.team_id
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       GROUP BY u.id, u.username, u.full_name, u.role, u.status, u.team_id, t.team_name, u.profile_image, u.created_at, u.allow_late_time, u.last_active
       ORDER BY u.created_at DESC`
    );
    res.json(rows.map((r) => ({ ...r, roles: r.roles_csv ? r.roles_csv.split(',') : [r.role] })));
  } catch (err) {
    console.error('GET /api/users error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── GET /api/users/teams — List all teams ──────────────────
router.get('/teams', auth, async (req, res) => {
  try {
    await ensureTeamsSchema(pool);
    const [rows] = await pool.query(
      `SELECT t.id, t.team_name, t.team_type, t.leader_user_id,
              t.is_active, t.notes,
              lu.full_name AS leader_name, lu.username AS leader_username, lu.role AS leader_role,
              COUNT(u.id) AS member_count,
              GROUP_CONCAT(DISTINCT u.role) AS team_roles,
              GROUP_CONCAT(DISTINCT u.id ORDER BY u.full_name) AS member_ids_csv,
              GROUP_CONCAT(DISTINCT u.full_name ORDER BY u.full_name SEPARATOR '||') AS member_names_csv
       FROM teams t
       LEFT JOIN users u ON u.team_id = t.id
       LEFT JOIN users lu ON lu.id = t.leader_user_id
       GROUP BY t.id, t.team_name, t.team_type, t.leader_user_id,
                t.is_active, t.notes, lu.full_name, lu.username, lu.role
       ORDER BY
         FIELD(t.team_type, 'office_install', 'office_ma', 'contractor_install', 'contractor_ma'),
         t.team_name`
    );
    res.json(
      rows.map((r) => {
        const memberIds = r.member_ids_csv
          ? String(r.member_ids_csv).split(',').map((id) => Number(id))
          : [];
        const memberNames = r.member_names_csv ? String(r.member_names_csv).split('||') : [];
        return {
          ...r,
          member_count: Number(r.member_count) || 0,
          member_ids: memberIds,
          members: memberIds.map((id, i) => ({ id, full_name: memberNames[i] || '' })),
          type_label: TEAM_TYPES[r.team_type]?.label || r.team_type,
          member_ids_csv: undefined,
          member_names_csv: undefined,
        };
      })
    );
  } catch (err) {
    console.error('GET /api/users/teams error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── GET /api/users/team-types — Metadata for UI ─────────────
router.get('/team-types', auth, (req, res) => {
  res.json(
    Object.entries(TEAM_TYPES).map(([key, meta]) => ({
      value: key,
      label: meta.label,
      roles: meta.roles,
    }))
  );
});

// ── POST /api/users/teams — Create a new team ──────────────────
router.post('/teams', auth, requireRole(ADMIN_ROLES), async (req, res) => {
  const {
    team_name,
    team_type = 'office_install',
    leader_user_id = null,
    member_ids = [],
    notes = null,
  } = req.body;

  if (!team_name || !String(team_name).trim()) {
    return res.status(400).json({ error: 'team_name is required' });
  }
  if (!isValidTeamType(team_type)) {
    return res.status(400).json({ error: 'invalid team_type' });
  }

  const conn = await pool.getConnection();
  try {
    await ensureTeamsSchema(conn);
    await conn.beginTransaction();

    const leaderId = leader_user_id ? Number(leader_user_id) : null;
    if (leaderId) {
      const leader = await loadUserWithRoles(conn, leaderId);
      if (!leader) {
        await conn.rollback();
        return res.status(400).json({ error: 'ไม่พบหัวหน้าทีมที่เลือก' });
      }
      if (!userHasAnyRole(leader, rolesForType(team_type))) {
        await conn.rollback();
        return res.status(400).json({
          error: `หัวหน้าทีมต้องเป็นบทบาท: ${rolesForType(team_type).join(', ')}`,
        });
      }
    }

    const [result] = await conn.query(
      `INSERT INTO teams (team_name, team_type, leader_user_id, notes)
       VALUES (?, ?, ?, ?)`,
      [
        String(team_name).trim(),
        team_type,
        leaderId,
        notes || null,
      ]
    );
    const teamId = result.insertId;
    await syncTeamMembers(conn, teamId, leaderId, member_ids);
    const jobSync = await syncOpenJobsForTeam(conn, teamId, leaderId);

    await conn.commit();
    res.status(201).json({
      message: 'Team created',
      id: teamId,
      jobs_synced: jobSync,
    });
  } catch (err) {
    await conn.rollback();
    console.error('Create team error:', err);
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Team name already exists' });
    }
    res.status(500).json({ error: 'Server error: ' + err.message });
  } finally {
    conn.release();
  }
});

// ── DELETE /api/users/teams/:id — Delete team ─────────────────
router.delete('/teams/:id', auth, requireRole(ADMIN_ROLES), async (req, res) => {
  const teamId = req.params.id;
  const force = req.query.force === '1' || req.query.force === 'true';
  const conn = await pool.getConnection();
  try {
    await ensureTeamsSchema(conn);
    await conn.beginTransaction();

    const [[cnt]] = await conn.query(
      'SELECT COUNT(*) AS c FROM users WHERE team_id = ?',
      [teamId]
    );
    if (cnt.c > 0 && !force) {
      await conn.rollback();
      return res.status(400).json({
        error: `ไม่สามารถลบทีมได้ เนื่องจากยังมีสมาชิก ${cnt.c} คน — กรุณาย้ายสมาชิกออกก่อน`,
      });
    }
    if (cnt.c > 0 && force) {
      // Keep every technician record intact — just detach them from the deleted team
      await conn.query('UPDATE users SET team_id = NULL WHERE team_id = ?', [teamId]);
    }
    await conn.query('DELETE FROM teams WHERE id = ?', [teamId]);
    await conn.commit();
    res.json({
      message: 'Team deleted successfully',
      detached_members: Number(cnt.c) || 0,
    });
  } catch (err) {
    await conn.rollback();
    console.error('Delete team error:', err);
    if (err.code === 'ER_ROW_IS_REFERENCED_2' || err.code === 'ER_ROW_IS_REFERENCED') {
      return res.status(400).json({
        error: 'ไม่สามารถลบทีมได้ เนื่องจากยังถูกอ้างอิงในระบบ กรุณาย้ายงาน/สมาชิกก่อน',
      });
    }
    res.status(500).json({ error: 'Server error: ' + err.message });
  } finally {
    conn.release();
  }
});

// ── PUT /api/users/teams/:id — Update team ────────────────────
router.put('/teams/:id', auth, requireRole(ADMIN_ROLES), async (req, res) => {
  const teamId = Number(req.params.id);
  const {
    team_name,
    team_type,
    leader_user_id,
    member_ids,
    notes,
    is_active,
  } = req.body;

  if (team_name !== undefined && !String(team_name).trim()) {
    return res.status(400).json({ error: 'team_name is required' });
  }
  if (team_type !== undefined && !isValidTeamType(team_type)) {
    return res.status(400).json({ error: 'invalid team_type' });
  }

  const conn = await pool.getConnection();
  try {
    await ensureTeamsSchema(conn);
    await conn.beginTransaction();

    const [[existing]] = await conn.query('SELECT * FROM teams WHERE id = ? LIMIT 1', [teamId]);
    if (!existing) {
      await conn.rollback();
      return res.status(404).json({ error: 'ไม่พบทีม' });
    }

    const nextType = team_type || existing.team_type || 'office_install';
    const nextName = team_name !== undefined ? String(team_name).trim() : existing.team_name;
    const nextLeader =
      leader_user_id !== undefined
        ? leader_user_id
          ? Number(leader_user_id)
          : null
        : existing.leader_user_id;
    const nextNotes = notes !== undefined ? notes || null : existing.notes;
    const nextActive =
      is_active !== undefined ? (is_active ? 1 : 0) : existing.is_active ?? 1;

    if (nextLeader) {
      const leader = await loadUserWithRoles(conn, nextLeader);
      if (!leader) {
        await conn.rollback();
        return res.status(400).json({ error: 'ไม่พบหัวหน้าทีมที่เลือก' });
      }
      if (!userHasAnyRole(leader, rolesForType(nextType))) {
        await conn.rollback();
        return res.status(400).json({
          error: `หัวหน้าทีมต้องเป็นบทบาท: ${rolesForType(nextType).join(', ')}`,
        });
      }
    }

    await conn.query(
      `UPDATE teams
       SET team_name = ?, team_type = ?, leader_user_id = ?, notes = ?, is_active = ?
       WHERE id = ?`,
      [nextName, nextType, nextLeader, nextNotes, nextActive, teamId]
    );

    if (member_ids !== undefined || leader_user_id !== undefined) {
      let nextMembers = member_ids;
      if (nextMembers === undefined) {
        const [cur] = await conn.query('SELECT id FROM users WHERE team_id = ?', [teamId]);
        nextMembers = cur.map((u) => u.id);
      }
      await syncTeamMembers(conn, teamId, nextLeader, nextMembers);
    }

    // งานเปิดในระบบตามหัวหน้าทีม + กระเป๋าตามสมาชิกทีม
    const jobSync = await syncOpenJobsForTeam(conn, teamId, nextLeader);

    await conn.commit();
    res.json({
      message: 'Team updated successfully',
      jobs_synced: jobSync,
    });
  } catch (err) {
    await conn.rollback();
    console.error('Update team error:', err);
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Team name already exists' });
    }
    res.status(500).json({ error: 'Server error: ' + err.message });
  } finally {
    conn.release();
  }
});

// ── POST /api/users — Create user ──────────────────────────
router.post('/', auth, requireRole(ADMIN_ROLES), async (req, res) => {
  let { username, password, full_name, role = 'technician', status = 'approved', team_id, extra_roles = [], allow_late_time } = req.body;
  const lateTime = allow_late_time || '08:30:00';
  const trimmedName = full_name != null ? String(full_name).trim() : '';
  const rawUsername = username != null ? String(username).trim() : '';
  const rawPassword = password != null ? String(password) : '';
  const extraRoleList = Array.isArray(extra_roles) ? extra_roles.filter(Boolean) : [];
  const allRoles = [...new Set([role, ...extraRoleList].filter(Boolean))];

  if (!trimmedName) {
    return res.status(400).json({ error: 'กรุณาระบุชื่อ-นามสกุล' });
  }

  // Only super_admin may create or assign super_admin accounts
  if (!requesterIsSuperAdmin(req.user) && allRoles.includes('super_admin')) {
    return res.status(403).json({ error: 'เฉพาะ Super Admin เท่านั้นที่สามารถสร้างหรือกำหนดสิทธิ์ Super Admin ได้' });
  }

  // Admin accounts must have explicit login credentials; roster-only roles (technicians/contractors/sales) do not
  const isAdminAccount = allRoles.some((r) => ADMIN_ROLES.includes(r));
  if (isAdminAccount && (!rawUsername || !rawPassword)) {
    return res.status(400).json({ error: 'บัญชีผู้ดูแลระบบต้องระบุชื่อผู้ใช้และรหัสผ่าน' });
  }

  const finalUsername = rawUsername || generateRosterUsername();
  // Unusable random secret when no password is supplied for roster-only accounts
  const finalPassword = rawPassword || crypto.randomBytes(32).toString('hex');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const hash = await bcrypt.hash(finalPassword, 10);
    const [result] = await conn.query(
      `INSERT INTO users (username, password_hash, full_name, role, status, team_id, allow_late_time)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [finalUsername, hash, trimmedName, role, status, team_id || null, lateTime]
    );
    const userId = result.insertId;

    // Seed user_roles with primary + extra roles
    for (const r of allRoles) {
      await conn.query(
        `INSERT IGNORE INTO user_roles (user_id, role) VALUES (?, ?)`, [userId, r]
      );
    }

    await conn.commit();
    res.status(201).json({ message: 'User created', id: userId, username: finalUsername });
  } catch (err) {
    await conn.rollback();
    console.error('Create user error:', err);
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Username already exists' });
    }
    res.status(500).json({ error: 'Server error: ' + err.message });
  } finally {
    conn.release();
  }
});

// ── PUT /api/users/:id/roles — Update user's multi-roles ───
router.put('/:id/roles', auth, requireRole(['super_admin']), async (req, res) => {
  const { roles = [] } = req.body;
  const userId = req.params.id;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(`DELETE FROM user_roles WHERE user_id = ?`, [userId]);
    for (const r of roles) {
      await conn.query(
        `INSERT IGNORE INTO user_roles (user_id, role) VALUES (?, ?)`, [userId, r]
      );
    }
    // Keep primary role in sync
    if (roles.length > 0) {
      await conn.query(`UPDATE users SET role = ? WHERE id = ?`, [roles[0], userId]);
    }
    await conn.commit();
    res.json({ message: 'Roles updated' });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: 'Server error' });
  } finally {
    conn.release();
  }
});

// ── PUT /api/users/:id — Update user details ──────────────
router.put('/:id', auth, requireRole(ADMIN_ROLES), async (req, res) => {
  const { username, password, full_name, role, status, team_id, extra_roles, allow_late_time } = req.body;
  const userId = req.params.id;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const oldUser = await loadUserWithRoles(conn, userId);
    if (!oldUser) {
      await conn.rollback();
      return res.status(404).json({ error: 'ไม่พบผู้ใช้' });
    }

    const nextRole = role || oldUser.role;
    const nextExtraRoles = Array.isArray(extra_roles) ? extra_roles.filter(Boolean) : oldUser.extra_roles;
    const allRoles = [...new Set([nextRole, ...nextExtraRoles].filter(Boolean))];

    // Prevent regular admin from editing or escalating to super_admin
    if (!requesterIsSuperAdmin(req.user)) {
      const targetIsSuperAdmin = userHasAnyRole(oldUser, ['super_admin']);
      if (targetIsSuperAdmin || allRoles.includes('super_admin')) {
        await conn.rollback();
        return res.status(403).json({ error: 'เฉพาะ Super Admin เท่านั้นที่สามารถแก้ไขหรือกำหนดสิทธิ์ Super Admin ได้' });
      }
    }

    const nextFullName = full_name !== undefined ? String(full_name).trim() : oldUser.full_name;
    if (!nextFullName) {
      await conn.rollback();
      return res.status(400).json({ error: 'กรุณาระบุชื่อ-นามสกุล' });
    }
    const rawUsername = username !== undefined ? String(username).trim() : oldUser.username;
    const nextUsername = rawUsername || oldUser.username || generateRosterUsername();
    const nextStatus = status || oldUser.status || 'approved';
    const nextLateTime = allow_late_time !== undefined
      ? (allow_late_time || '08:30:00')
      : (oldUser.allow_late_time || '08:30:00');

    let query = 'UPDATE users SET username=?, full_name=?, role=?, status=?, team_id=?, allow_late_time=?';
    let params = [nextUsername, nextFullName, nextRole, nextStatus, team_id || null, nextLateTime];

    if (password) {
      const hash = await bcrypt.hash(String(password), 10);
      query += ', password_hash=?';
      params.push(hash);
    }

    query += ' WHERE id=?';
    params.push(userId);

    await conn.query(query, params);

    // Update user_roles
    await conn.query(`DELETE FROM user_roles WHERE user_id = ?`, [userId]);
    for (const r of allRoles) {
      await conn.query(
        `INSERT IGNORE INTO user_roles (user_id, role) VALUES (?, ?)`, [userId, r]
      );
    }

    const nextTeamId = team_id || null;
    const prevTeamId = oldUser?.team_id || null;
    if (String(prevTeamId || '') !== String(nextTeamId || '')) {
      await ensureTeamsSchema(conn);
      // If this user is a team leader, keep teams.leader on their new team membership
      const [[ledTeam]] = await conn.query(
        'SELECT id FROM teams WHERE leader_user_id = ? LIMIT 1',
        [userId]
      );
      if (ledTeam && nextTeamId && Number(ledTeam.id) !== Number(nextTeamId)) {
        // Leader moved to another team id — clear leadership on old team record if mismatched
        // (leadership should follow the team they lead; membership already updated)
      }
      await syncOpenJobsForUserTeamChange(conn, userId, nextTeamId);
      if (prevTeamId) {
        const [[prevTeam]] = await conn.query(
          'SELECT leader_user_id FROM teams WHERE id = ? LIMIT 1',
          [prevTeamId]
        );
        if (prevTeam) {
          await syncOpenJobsForTeam(conn, prevTeamId, prevTeam.leader_user_id || null);
        }
      }
      if (nextTeamId) {
        const [[nextTeam]] = await conn.query(
          'SELECT leader_user_id FROM teams WHERE id = ? LIMIT 1',
          [nextTeamId]
        );
        if (nextTeam) {
          await syncOpenJobsForTeam(conn, nextTeamId, nextTeam.leader_user_id || null);
        }
      }
    }

    await conn.commit();

    if (nextStatus === 'approved' && oldUser?.status === 'pending') {
      notifyUserApproved({
        userId,
        userName: nextFullName || oldUser?.full_name || '',
        actorId: req.user?.id,
      }).catch((e) => console.error('notifyUserApproved:', e.message));
    }

    res.json({ message: 'User updated successfully' });
  } catch (err) {
    await conn.rollback();
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Username already exists' });
    }
    console.error('Update user error:', err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    conn.release();
  }
});

// ── DELETE /api/users/:id — Delete user ───────────────────
router.delete('/:id', auth, requireRole(ADMIN_ROLES), async (req, res) => {
  const userId = req.params.id;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Prevent regular admin from deleting a super_admin account
    const targetUser = await loadUserWithRoles(conn, userId);
    if (!targetUser) {
      await conn.rollback();
      return res.status(404).json({ error: 'ไม่พบผู้ใช้' });
    }
    if (!requesterIsSuperAdmin(req.user) && userHasAnyRole(targetUser, ['super_admin'])) {
      await conn.rollback();
      return res.status(403).json({ error: 'เฉพาะ Super Admin เท่านั้นที่สามารถลบบัญชี Super Admin ได้' });
    }

    // Delete child rows first
    await conn.query('DELETE FROM user_roles WHERE user_id = ?', [userId]);

    // Attempt to delete the user
    await conn.query('DELETE FROM users WHERE id = ?', [userId]);

    await conn.commit();
    res.json({ message: 'User deleted successfully' });
  } catch (err) {
    await conn.rollback();
    console.error('Delete user error:', err);
    // Handle foreign key constraint error
    if (err.code === 'ER_ROW_IS_REFERENCED_2' || err.code === 'ER_ROW_IS_REFERENCED') {
      return res.status(400).json({ error: 'ไม่สามารถลบได้ เนื่องจากผู้ใช้นี้มีประวัติผูกกับข้อมูลอื่นแล้ว (เช่น ข้อมูลงาน หรือรายการน้ำมัน) แนะนำให้ไปที่แก้ไขแล้วเปลี่ยนสถานะเป็น "ระงับการใช้งาน" แทนครับ' });
    }
    res.status(500).json({ error: 'Server error: ' + err.message });
  } finally {
    conn.release();
  }
});

// ── GET /api/users/settings/late_time — Get late times ─────
router.get('/settings/late_time', auth, requireRole(ADMIN_ROLES), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT setting_key, setting_value FROM system_settings WHERE setting_key LIKE 'late_time%'`
    );
    const settings = rows.reduce((acc, row) => {
      acc[row.setting_key] = row.setting_value;
      return acc;
    }, {});
    res.json(settings);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// ── PUT /api/users/settings/late_time — Update late times ───
router.put('/settings/late_time', auth, requireRole(ADMIN_ROLES), async (req, res) => {
  const settings = req.body; // e.g., { late_time: '08:30:00', late_time_technician: '09:00:00' }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    for (const [key, value] of Object.entries(settings)) {
      if (key.startsWith('late_time')) {
        await conn.query(
          `INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?)
           ON DUPLICATE KEY UPDATE setting_value = ?`,
          [key, value, value]
        );
      }
    }
    await conn.commit();
    res.json({ message: 'Late times updated successfully' });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: 'Server error' });
  } finally {
    conn.release();
  }
});

module.exports = router;
