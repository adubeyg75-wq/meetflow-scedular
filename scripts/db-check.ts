import { getPrisma } from "../src/lib/db";
import { getDatabaseUrl } from "../src/lib/env";

function maskedTarget(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}/${parsed.pathname.replace(/^\//, "")}`;
  } catch {
    return "(unparseable URL)";
  }
}

async function main(): Promise<void> {
  const url = getDatabaseUrl();
  console.log(`Checking PostgreSQL connection to ${maskedTarget(url)} (credentials hidden)...`);
  const prisma = getPrisma();
  try {
    const rows = await prisma.$queryRaw<Array<{ ok: number }>>`SELECT 1 AS ok`;
    if (rows.length !== 1 || rows[0]?.ok !== 1) {
      throw new Error("Unexpected response from SELECT 1");
    }
    console.log("Database connection OK.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Database check failed: ${message}`);
  process.exit(1);
});
