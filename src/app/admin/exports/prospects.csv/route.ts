// GET /admin/exports/prospects.csv: every unverified organization for the Notion CRM (SPEC 5.12).

import { csvFilename, csvResponse, csvStream } from '@/lib/admin/csv';
import {
  exportFailed,
  exportGate,
  isRouterRequest,
  routerRequestResponse,
} from '@/lib/admin/export-route';
import { PROSPECTS_HEADER, prospectRows, readProspectPage } from '@/lib/admin/exports';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  // A Link prefetch or client navigation never runs the export (src/lib/admin/export-route.ts).
  if (isRouterRequest(request)) return routerRequestResponse();
  const gate = await exportGate();
  if (!gate.ok) return gate.response;
  try {
    // The first page is read before the response starts, so a database failure is a 500, not a
    // download that stops after the header.
    const firstPage = await readProspectPage(gate.admin, 0);
    return csvResponse(
      csvFilename('vcn-prospects', new Date()),
      csvStream(PROSPECTS_HEADER, prospectRows(gate.admin, firstPage)),
    );
  } catch (error) {
    return exportFailed(error);
  }
}
