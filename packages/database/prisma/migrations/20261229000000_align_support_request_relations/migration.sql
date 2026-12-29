-- Match SupportRequest in schema.prisma. The original migration used RESTRICT,
-- which prevents deleting an organization with tickets on migration-built DBs.
ALTER TABLE "support_requests"
  DROP CONSTRAINT "support_requests_organizationId_fkey",
  DROP CONSTRAINT "support_requests_userId_fkey",
  ADD CONSTRAINT "support_requests_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "support_requests_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
