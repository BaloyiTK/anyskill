export function shouldPreserveCompletedJourney(current, requests, explicitlyOpenedRequestId = null) {
  if (!current || current.engagementStatus !== "COMPLETED") return false;

  const currentIndex = requests.findIndex((request) => request.id === current.requestId);
  if (currentIndex < 0) return false;
  const currentRequest = requests[currentIndex];
  if (!currentRequest || currentRequest.status === "CANCELLED"
    || currentRequest.jobEngagement?.status !== "COMPLETED") return false;

  // The API returns Seeker requests newest-first. Check both list order and
  // timestamps so equal-millisecond creations cannot revive an older journey.
  const hasNewerRequest = requests.some((request, index) => {
    if (request.id === current.requestId) return false;
    if (index < currentIndex) return true;
    const candidateTime = Date.parse(request.createdAt);
    const currentTime = Date.parse(currentRequest.createdAt);
    return Number.isFinite(candidateTime) && Number.isFinite(currentTime) && candidateTime > currentTime;
  });
  if (hasNewerRequest) return false;

  // An explicitly opened completed item remains readable from Activities,
  // even after it has already been rated. Automatic restoration remains optional.
  if (current.requestId === explicitlyOpenedRequestId) return true;
  return currentRequest.jobEngagement.review == null;
}

export function findNextUnratedCompletedRequest(requests, currentRequestId, ratedRequestIds, dismissedRequestIds) {
  return requests.find((request) =>
    request.id !== currentRequestId
    && request.status !== "CANCELLED"
    && request.jobEngagement?.status === "COMPLETED"
    && request.jobEngagement.review == null
    && !ratedRequestIds.has(request.id)
    && !dismissedRequestIds.has(request.id),
  );
}
