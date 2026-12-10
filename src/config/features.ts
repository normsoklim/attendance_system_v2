// Central feature flags for UI features that are kept in the codebase
// but hidden by default until they are ready to be used.
//
// Face enrollment / face login:
//   - Hidden by default (the feature is not in use yet).
//   - All components, routes, and APIs are kept intact — nothing is deleted.
//   - To show it again, set NEXT_PUBLIC_FACE_FEATURES_ENABLED=true
//     in .env (and restart / redeploy), or flip the default below to true.
export const FACE_FEATURES_ENABLED =
  process.env.NEXT_PUBLIC_FACE_FEATURES_ENABLED === "true";
