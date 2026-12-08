// US-PR-11: reprint number 0 is the normal print job; every higher number is a reprint for a return
export function isReprint(job: { reprintNumber: number }): boolean {
  return job.reprintNumber > 0;
}
