import { toCsv } from './import/namemap';

export function csvResponse(filename: string, header: string[], rows: (string | number | null | undefined)[][]): Response {
  return new Response(toCsv(header, rows), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'cache-control': 'no-store',
    },
  });
}
