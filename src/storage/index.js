// Storage domain entry: storage intelligence, file organization, Drive
// and encrypted-backup primitives. Worker secrets only; no values here.
export { LOCATIONS, AUDIT, SEED_ENTRIES, decideStorage,
  normalizeRegistryEntry, findDuplicates, monitor, sha256Hex,
  isCredentialArtifact, STORAGE_POLICY, classifyFile, storagePolicyReport,
  admissionCheck, compressionPlan, compressLossless, selectiveBackupPlan,
  tempExpiryPlan, screenshotDecision, incrementalVersion, summarizeLogs,
  growthForecast, savingsReport } from "../storage.js";
export { classifyArtifact, suggestName, logicalPath, searchFiles,
  buildTree, versionPlan, archiveSuggestions, projectOverview, previewOf,
  organizePlan, fileAnalytics, isSecretName, slugify } from "../files.js";
export { cooldownFor, driveConfig, driveUpload, driveDownload,
  driveVerify, mimeFor, encryptBackup, restoreTest, quotaGovernor,
  BACKUP_TABLES, unb64, b64 } from "../limitations.js";
