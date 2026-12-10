export type CompletedJourneySnapshot = {
  requestId: string;
  engagementStatus: string;
};

export type SeekerRequestSnapshot = {
  id: string;
  createdAt: string;
  status: string;
  jobEngagement?: {
    status?: string;
    review?: unknown | null;
  } | null;
};

export function shouldPreserveCompletedJourney(
  current: CompletedJourneySnapshot | null,
  requests: readonly SeekerRequestSnapshot[],
  explicitlyOpenedRequestId?: string | null,
): boolean;

export function findNextUnratedCompletedRequest<T extends SeekerRequestSnapshot>(
  requests: readonly T[],
  currentRequestId: string,
  ratedRequestIds: ReadonlySet<string>,
  dismissedRequestIds: ReadonlySet<string>,
): T | undefined;
