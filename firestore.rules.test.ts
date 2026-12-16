/**
 * Security Rules Verification Suite (Dirty Dozen Invariants)
 * Validates all 12 adversarial payloads against firestore.rules constraints.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  rationale: string;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated read on collected_data',
    path: '/users/userA/collected_data/rec1',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    rationale: 'isSignedIn() requires request.auth != null.',
  },
  {
    id: 2,
    name: 'Cross-user write on sources',
    path: '/users/userA/sources/src1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'isOwner(userId) requires request.auth.uid == userId.',
  },
  {
    id: 3,
    name: 'Unverified email write on collection_jobs',
    path: '/users/userA/collection_jobs/job1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'isVerifiedUser() enforces request.auth.token.email_verified == true.',
  },
  {
    id: 4,
    name: 'Self-assigned admin role on UserProfile create',
    path: '/users/userA',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'isValidUserCreate enforces role == "collector" for non-admin users.',
  },
  {
    id: 5,
    name: 'Shadow ghost field on collected_data create',
    path: '/users/userA/collected_data/rec1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'keys().hasOnly(...) rejects unallowlisted fields.',
  },
  {
    id: 6,
    name: 'ID poisoning with invalid characters or >128 length',
    path: '/users/userA/sources/bad..id',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'isValidId() enforces ^[a-zA-Z0-9_\\-]+$ and size <= 128.',
  },
  {
    id: 7,
    name: 'Oversized string value poisoning',
    path: '/users/userA/collected_data/rec1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'isValidCollectedRecord enforces title.size() <= 500 and content.size() <= 20000.',
  },
  {
    id: 8,
    name: 'Type-poisoned array element in keywords',
    path: '/users/userA/collection_jobs/job1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'isValidStringList checks size <= 25 and keywords[0] is string.',
  },
  {
    id: 9,
    name: 'Client-forged timestamp on create',
    path: '/users/userA/collected_data/rec1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'collectedAt == request.time blocks forged timestamps.',
  },
  {
    id: 10,
    name: 'Overwrite attempt on immutable collected_data',
    path: '/users/userA/collected_data/rec1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'collected_data explicitly sets allow update: if false.',
  },
  {
    id: 11,
    name: 'Mutating terminal COMPLETED collection_job',
    path: '/users/userA/collection_jobs/job1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'Terminal state lock blocks updates when existing().status in ["COMPLETED", "STOPPED"].',
  },
  {
    id: 12,
    name: 'List query missing ownerId invariant',
    path: '/users/userA/collected_data',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    rationale: 'allow list checks isOwner(userId) && resource.data.ownerId == request.auth.uid.',
  },
];
