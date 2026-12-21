import * as dotenv from "dotenv";
dotenv.config();
dotenv.config({ path: ".env.local", override: true });

import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: {
    // Migrations and `db pull` need a direct (non-pooled) connection.
    // `prisma generate` never connects, so a placeholder keeps CI and Vercel
    // builds working without secrets present.
    url: process.env.DIRECT_URL || "postgresql://placeholder:5432/placeholder",
  },
});
