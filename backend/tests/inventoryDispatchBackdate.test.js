const assert = require("node:assert/strict");
const { test } = require("node:test");
const express = require("express");

let queries = [];
let committed = false;

const dbPath = require.resolve("../config/db");
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    query: async (sql, params) => {
      queries.push({ sql, params });
      if (/SELECT full_name FROM users/i.test(sql)) {
        return [[{ full_name: "ช่างทดสอบ" }]];
      }
      return [[]];
    },
    getConnection: async () => ({
      beginTransaction: async () => {},
      commit: async () => {
        committed = true;
      },
      rollback: async () => {},
      release: () => {},
      query: async (sql, params) => {
        queries.push({ sql, params });
        if (/SELECT team_id FROM users/i.test(sql)) {
          return [[{ team_id: 2 }]];
        }
        if (/FROM inventory_items ii/i.test(sql)) {
          return [[{
            id: 55,
            model_id: 10,
            sn: "SN-TEST-01",
            quantity: 1,
            has_sn: 1,
            product_name: "Router",
            model_name: "AX3000",
          }]];
        }
        return [{ insertId: 99 }];
      },
    }),
  },
};

const authPath = require.resolve("../middleware/auth");
require.cache[authPath] = {
  id: authPath,
  filename: authPath,
  loaded: true,
  exports: {
    auth: (req, res, next) => {
      req.user = { id: 1, role: "admin" };
      next();
    },
    requireRole: (roles) => (req, res, next) =>
      roles.includes(req.user.role) ? next() : res.sendStatus(403),
  },
};

const notifyPath = require.resolve("../utils/inventoryNotifications");
require.cache[notifyPath] = {
  id: notifyPath,
  filename: notifyPath,
  loaded: true,
  exports: {
    notifyInventoryDispatched: async () => {},
    notifyInventoryTransferred: async () => {},
  },
};

const app = express();
app.use(express.json());
app.use("/inventory", require("../routes/inventory"));

test("dispatch supports backdated dispatch_month validation and records month timestamp", async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${server.address().port}/inventory/dispatch`;

  try {
    // 1. Invalid format -> 400
    const badFmt = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_user_id: 3, items: [{ id: 55, quantity_to_dispatch: 1 }], dispatch_month: "2026-13" }),
    });
    assert.equal(badFmt.status, 400);

    // 2. Future month -> 400
    const futureRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_user_id: 3, items: [{ id: 55, quantity_to_dispatch: 1 }], dispatch_month: "2099-01" }),
    });
    assert.equal(futureRes.status, 400);

    // 3. Valid past month -> 200 & logs created_at in that month
    queries = [];
    committed = false;
    const okRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_user_id: 3, items: [{ id: 55, quantity_to_dispatch: 1 }], dispatch_month: "2026-10" }),
    });
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.equal(body.isBackdated, true);
    assert.equal(body.dispatchMonth, "2026-10");
    assert.equal(committed, true);

    const updateItem = queries.find((q) => /UPDATE inventory_items/i.test(q.sql));
    assert.ok(updateItem);
    assert.match(updateItem.params[2], /^2026-10-\d{2} \d{2}:\d{2}:\d{2}$/);

    const insertLog = queries.find((q) => /INSERT INTO inventory_logs/i.test(q.sql));
    assert.ok(insertLog);
    assert.match(insertLog.sql, /created_at/);
    assert.match(insertLog.params[4], /เบิกย้อนหลัง \(ต\.ค\. 2569\)/);
    assert.match(insertLog.params[5], /^2026-10-\d{2} \d{2}:\d{2}:\d{2}$/);

    // 4. Normal dispatch -> 200, isBackdated false, uses NOW()
    queries = [];
    const normalRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_user_id: 3, items: [{ id: 55, quantity_to_dispatch: 1 }] }),
    });
    assert.equal(normalRes.status, 200);
    const normalBody = await normalRes.json();
    assert.equal(normalBody.isBackdated, false);
    const normalUpdate = queries.find((q) => /UPDATE inventory_items/i.test(q.sql));
    assert.match(normalUpdate.sql, /dispatched_at = NOW\(\)/);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
