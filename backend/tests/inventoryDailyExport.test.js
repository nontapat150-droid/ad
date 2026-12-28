const assert = require("node:assert/strict");
const { test } = require("node:test");
const express = require("express");

let calls = [];
const dbPath = require.resolve("../config/db");
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    query: async (sql, params) => {
      calls.push({ sql, params });
      return [[{
        id: 1,
        dispatch_day: "15",
        dispatch_date: "2026-10-15",
        user_id: 7,
        user_name: "ช่างทดสอบ",
        team_id: 2,
        team_name: "ทีม A",
        product_name: "สายม้วน 1000 m",
        category: "FTTH",
        model_name: "เมตร",
        unit: "เมตร",
        quantity: "500.5",
      }]];
    },
  },
};

const authPath = require.resolve("../middleware/auth");
require.cache[authPath] = {
  id: authPath,
  filename: authPath,
  loaded: true,
  exports: {
    auth: (req, res, next) => {
      req.user = { role: req.headers["x-role"] || "admin" };
      next();
    },
    requireRole: (roles) => (req, res, next) =>
      roles.includes(req.user.role) ? next() : res.sendStatus(403),
  },
};

const app = express();
app.use("/inventory", require("../routes/inventory"));

test("monthly daily-export validates params, enforces role, and applies team/user/category filters", async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${server.address().port}/inventory/monthly-summary/daily-export`;

  try {
    assert.equal((await fetch(`${url}?month=2026-13`)).status, 400);
    assert.equal((await fetch(`${url}?month=2026-10&team_id=abc`)).status, 400);
    assert.equal((await fetch(`${url}?month=2026-10&user_id=0`)).status, 400);
    assert.equal(
      (await fetch(`${url}?month=2026-10`, { headers: { "x-role": "technician" } })).status,
      403
    );
    assert.equal(calls.length, 0);

    // Filtered by team + multiple categories
    const res = await fetch(`${url}?month=2026-10&team_id=2&categories=FTTH,สายไฟ`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body[0].dispatch_day, 15);
    assert.equal(body[0].quantity, 500.5);
    assert.match(calls[0].sql, /u\.team_id = \?/);
    assert.match(calls[0].sql, /IN \(\?,\?\)/);
    assert.deepEqual(calls[0].params, ["2026-10-01", "2026-11-01", 2, "FTTH", "สายไฟ"]);

    // Filtered by unknown user
    const res2 = await fetch(`${url}?month=2026-12&user_id=unknown`);
    assert.equal(res2.status, 200);
    assert.match(calls[1].sql, /il\.to_user_id IS NULL/);
    assert.deepEqual(calls[1].params, ["2026-12-01", "2027-01-01"]);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
