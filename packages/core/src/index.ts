export {
  RESTRICTION_TYPES,
  RestrictionValidationError,
  hasRestriction,
  parseRestriction,
  parseRestrictionSet,
} from './restrictions.ts';
export type {
  AllowPeople,
  AllowedLocation,
  DenyPeople,
  MaxViewers,
  NoExtDisplay,
  NoExtRecording,
  NumViewers,
  RecordSa,
  Restriction,
  RestrictionSet,
  RestrictionType,
  ViewTogether,
} from './restrictions.ts';
export { canonicalize, restrictionDigest } from './canonical.ts';
export { describeRestriction, describeUnmet } from './describe.ts';
export type {
  AssessmentRequest,
  Assessor,
  CameraAssessment,
  CameraStatus,
  DisplayAssessment,
  DisplayStatus,
  FaceObservation,
  LocationAssessment,
  LocationStatus,
  ObjectAssessment,
  ObjectDetection,
  ObjectStatus,
  ScreenObservation,
  SituationalAssessment,
} from './assessment.ts';
export { evaluateAccess } from './decision.ts';
export type {
  AccessDecision,
  AuditRecord,
  EvaluationContext,
  Verdict,
  VerdictReason,
  VerdictStatus,
  ViewerEvent,
  ViewerState,
  ViewerTally,
} from './decision.ts';
export type { DeviceIdentity, Jwk, PackageView, ProtectedPackage } from './envelope.ts';
export type {
  AccountEntry,
  AuditEntry,
  AuditKind,
  AuthVerifyRequest,
  KeyRefusal,
  KeyRefusalReason,
  OpenPermitRequest,
  PackageSummary,
  PermitResponse,
  PushMessage,
  SaSummary,
  SourceEvent,
  ViewerTotalReport,
} from './protocol.ts';
export { ScriptedAssessor, assessmentWithFaces } from './fakes.ts';
export { createKeyReleaseGate, type KeyReleaseResult } from './keyRelease.ts';
export {
  RECORDING_DEVICE_LABELS,
  countFaces,
  evaluate,
  evaluateRestriction,
  haversineM,
  startTally,
  summarize,
  tallyViewers,
} from './evaluate.ts';
export {
  applyAnswer,
  composePermit,
  effectiveRestrictions,
  isNewRefusal,
  reduceViewer,
} from './viewerMachine.ts';
export type { AnswerOutcome, PermitInForce } from './viewerMachine.ts';
export { MAX_FRAME_BYTES, isFrameJpeg, parseSaSummary } from './saWire.ts';

export {
  bindingAad,
  decryptContent,
  encryptContent,
  fromBase64Url,
  generateContentKey,
  generateDeviceKeys,
  exportPublicJwk,
  signChallenge,
  verifyChallenge,
  toBase64Url,
} from './crypto.ts';
export type { EncryptedContent, DeviceKeys } from './crypto.ts';

export { TICK_MS, countAbove, observedOf, summarizeSamples, tallyTrials } from './measure.ts';
export type { ConfusionTally, Expected, LabelledTrial, Observed, Rate, SampleSummary, SituationTally } from './measure.ts';
