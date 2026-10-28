// GET /admin/exports/members.csv: every organization with a membership (SPEC 5.12).

import { csvFilename, csvResponse, csvStream } from '@/lib/admin/csv';
import {
  exportFailed,
  exportGate,
  isRouterRequest,
  routerRequestResponse,
} from '@/lib/admin/export-route';
import { MEMBERS_HEADER, memberRow, readMembers } from '@/lib/admin/exports';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  // A Link prefetch or client navigation never runs the export (src/lib/admin/export-route.ts).
  if (isRouterRequest(request)) return routerRequestResponse();
  const gate = await exportGate();
  if (!gate.ok) return gate.response;
  try {
    const members = await readMembers(gate.admin);
    return csvResponse(
      csvFilename('vcn-members', new Date()),
      csvStream(
        MEMBERS_HEADER,
        members.map(({ member, email }) => memberRow(member, email)),
      ),
    );
  } catch (error) {
    return exportFailed(error);
  }
}
