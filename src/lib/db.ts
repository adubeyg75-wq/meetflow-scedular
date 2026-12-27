import { PrismaClient } from "@prisma/client";
import { getDatabaseUrl } from "./env";

let prismaClient: PrismaClient | undefined;

/**
 * Lazily creates the Prisma client so builds with an empty DATABASE_URL succeed.
 * Callers that need the database get a clear error message instead of a opaque
 * Prisma connection failure.
 */
export function getPrisma(): PrismaClient {
  getDatabaseUrl();
  if (!prismaClient) {
    prismaClient = new PrismaClient();
  }
  return prismaClient;
}
