/**
 * App routes. IDs travel in the query string (/recordings/view?id=…) instead of the
 * path so the frontend builds as plain static files (next build → out/).
 *
 * Decision: static export | the site is served as static files from S3 + CloudFront, which
 *   works the same in the client's AWS account. Path segments like /recordings/[id] would
 *   need a server.
 */

const q = (params: Record<string, string>) => new URLSearchParams(params).toString();

export const programHref = (programId: string) => `/programs/view/?${q({ id: programId })}`;

export const recordingHref = (recordingId: string) => `/recordings/view/?${q({ id: recordingId })}`;

export const reportHref = (report: { programId: string; id: string }) =>
  `/reports/view/?${q({ programId: report.programId, reportId: report.id })}`;

export const uploadHref = (programId?: string) => (programId ? `/upload/?${q({ programId })}` : '/upload/');
