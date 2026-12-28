const { spawn, spawnSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();
const failedMigration = "20261226100000_add_provider_job_feed_indexes";

function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit", shell: false });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Command failed: ${command} ${args.join(" ")} (exit ${result.status})`);
  }
}

async function recoverKnownFailedMigration() {
  try {
    const [{ migrationTableExists }] = await prisma.$queryRaw`
      SELECT to_regclass('"public"."_prisma_migrations"') IS NOT NULL AS "migrationTableExists"
    `;

    if (!migrationTableExists) {
      console.log("No Prisma migration history table found; skipping failed-migration recovery on a fresh database.");
      return;
    }

    const rows = await prisma.$queryRaw`
      SELECT finished_at, rolled_back_at
      FROM "_prisma_migrations"
      WHERE migration_name = ${failedMigration}
      ORDER BY started_at DESC
      LIMIT 1
    `;

    const migration = rows[0];
    if (migration && migration.finished_at === null && migration.rolled_back_at === null) {
      console.warn(`Recovering known failed migration: ${failedMigration}`);
      run("pnpm", ["exec", "prisma", "migrate", "resolve", "--rolled-back", failedMigration]);
    }
  } finally {
    await prisma.$disconnect();
  }
}

async function main() {
  await recoverKnownFailedMigration();
  run("pnpm", ["exec", "prisma", "migrate", "deploy"]);

  const server = spawn("node", ["dist/main.js"], { stdio: "inherit" });
  const forwardSignal = (signal) => server.kill(signal);
  process.on("SIGTERM", () => forwardSignal("SIGTERM"));
  process.on("SIGINT", () => forwardSignal("SIGINT"));
  server.on("exit", (code, signal) => {
    process.exitCode = code ?? (signal ? 1 : 0);
  });
}

main().catch((error) => {
  console.error("API startup migration recovery failed:", error);
  process.exitCode = 1;
});
