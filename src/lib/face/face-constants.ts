// src/lib/face/face-constants.ts
// Shared face-recognition constants.
//
// Kept in its own module (no TensorFlow.js / face-api imports) so both the
// browser recognition module and the server API routes can import them without
// pulling the heavy ML runtime into the server bundle.

/** Folder (relative to the site root) holding the face-api.js model files. */
export const FACE_RECOGNITION_MODEL_DIR = "/models/face-recognition";

/** Identifies the model that produced a descriptor (stored on the FaceProfile). */
export const FACE_RECOGNITION_MODEL_VERSION = "face-api-128d-v1";

/** Descriptor dimensions produced by the bundled recognition model. */
export const FACE_DESCRIPTOR_DIMENSIONS = 128;