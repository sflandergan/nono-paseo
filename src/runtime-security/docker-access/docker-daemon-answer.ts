import type { DockerDaemonAnswer } from "./docker-daemon-client.ts";

/** Names the outcomes of a Docker daemon answer; a daemon that did not answer has none of them. */

export function isOk(answer: DockerDaemonAnswer): answer is AnswerWithStatus<200> {
  return answer.reachable && answer.status === 200;
}

export function isCreated(answer: DockerDaemonAnswer): answer is AnswerWithStatus<201> {
  return answer.reachable && answer.status === 201;
}

export function isNotFound(answer: DockerDaemonAnswer): answer is AnswerWithStatus<404> {
  return answer.reachable && answer.status === 404;
}

export function isConflict(answer: DockerDaemonAnswer): answer is AnswerWithStatus<409> {
  return answer.reachable && answer.status === 409;
}

/**
 * An answer with this HTTP status. The literal status keeps other answered statuses possible when
 * a check is false.
 */
type AnswerWithStatus<Status extends number> = Extract<
  DockerDaemonAnswer,
  { readonly reachable: true }
> & { readonly status: Status };
