/** Only reader routes, never arbitrary redirect targets or storage URLs. */
export function readerPath(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const match = /^\/(fo\/(?:updates|library|quizzes)|staff\/supervisor\/quizzes)\/([1-9]\d{0,9})$/.exec(value);
  return match && Number(match[2]) <= 2147483647 ? value : undefined;
}

export function publishedForReader(update: { publishedAt: Date; audience: { supervisors?: boolean } }, role: string) {
  return update.publishedAt.getTime() <= Date.now() && !(role === 'fo' && update.audience.supervisors);
}
