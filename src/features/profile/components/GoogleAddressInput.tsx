// src/features/profile/components/GoogleAddressInput.tsx

"use client";

import { useEffect, useRef, useState } from "react";

// Minimal typings for the parts of the Google Maps JS API we use here, so we
// do not need to pull in the full @types/google.maps package.
interface GooglePlaceResult {
  formatted_address?: string;
  address_components?: Array<{
    long_name: string;
    short_name: string;
    types: string[];
  }>;
}

interface GoogleAutocompleteInstance {
  addListener: (event: "place_changed", listener: () => void) => void;
}

interface GoogleMapsNamespace {
  maps: {
    places: {
      Autocomplete: new (
        input: HTMLInputElement,
        options?: Record<string, unknown>
      ) => GoogleAutocompleteInstance;
    };
  };
}

declare global {
  interface Window {
    google?: GoogleMapsNamespace;
    // Google calls this global when the API key is invalid / not authorised.
    gm_authFailure?: () => void;
  }
}

const GOOGLE_MAPS_SCRIPT_ID = "google-maps-places-script";
let mapsLoaderPromise: Promise<GoogleMapsNamespace> | null = null;

/**
 * Loads the Google Maps JavaScript API (with the Places library) exactly once.
 * Reuses an existing <script> tag / in-flight promise so multiple address
 * inputs on the page share a single network load.
 */
function loadGoogleMaps(apiKey: string): Promise<GoogleMapsNamespace> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Google Maps can only load in the browser."));
  }
  if (window.google?.maps?.places) {
    return Promise.resolve(window.google);
  }
  if (mapsLoaderPromise) {
    return mapsLoaderPromise;
  }

  mapsLoaderPromise = new Promise<GoogleMapsNamespace>((resolve, reject) => {
    const existing = document.getElementById(GOOGLE_MAPS_SCRIPT_ID) as HTMLScriptElement | null;
    const script = existing ?? document.createElement("script");
    script.id = GOOGLE_MAPS_SCRIPT_ID;
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(
      apiKey
    )}&libraries=places&loading=async`;

    script.addEventListener("load", () => {
      if (window.google?.maps?.places) {
        resolve(window.google);
      } else {
        mapsLoaderPromise = null;
        reject(new Error("Google Maps Places library failed to initialise."));
      }
    });
    script.addEventListener("error", () => {
      mapsLoaderPromise = null;
      reject(new Error("Failed to load Google Maps script."));
    });

    if (!existing) {
      document.head.appendChild(script);
    }
  });

  return mapsLoaderPromise;
}

type Status = "no-key" | "loading" | "ready" | "error";

export default function GoogleAddressInput({
  id,
  value,
  onChange,
  placeholder,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<Status>("loading");
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;

  // Keep the latest onChange in a ref so the autocomplete listener (registered
  // once) always calls the current handler without being re-bound.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!apiKey) {
      setStatus("no-key");
      return;
    }
    if (!inputRef.current) return;

    let cancelled = false;
    let autocomplete: GoogleAutocompleteInstance | null = null;

    // If the key is rejected (e.g. Places API not enabled / referrer blocked),
    // Google invokes this global callback. Surface it as an error state.
    const prevAuthFailure = window.gm_authFailure;
    window.gm_authFailure = () => {
      if (!cancelled) setStatus("error");
    };

    loadGoogleMaps(apiKey)
      .then((google) => {
        if (cancelled || !inputRef.current) return;
        autocomplete = new google.maps.places.Autocomplete(inputRef.current, {
          fields: ["formatted_address", "address_components"],
          types: ["address"],
        });
        autocomplete.addListener("place_changed", () => {
          const selected = (
            autocomplete as unknown as { getPlace?: () => GooglePlaceResult }
          ).getPlace?.();
          const formatted =
            selected?.formatted_address ||
            selected?.address_components?.map((c) => c.long_name).join(", ") ||
            "";
          if (formatted) {
            onChangeRef.current(formatted);
          }
        });
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });

    return () => {
      cancelled = true;
      autocomplete = null;
      window.gm_authFailure = prevAuthFailure;
    };
  }, [apiKey]);

  return (
    <div className="field google-address-field">
      <input
        ref={inputRef}
        id={id}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        autoComplete="off"
      />
      {status === "ready" && (
        <span className="google-address-hint" aria-hidden="true">
          Powered by Google
        </span>
      )}
      {status === "loading" && (
        <span className="google-address-hint" aria-hidden="true">
          Loading Google Maps…
        </span>
      )}
      {status === "error" && (
        <span className="google-address-hint google-address-hint--error">
          Google Maps could not load. Enable the “Places API” + “Maps JavaScript
          API” for the key and allow this site’s domain, then restart the server.
        </span>
      )}
    </div>
  );
}