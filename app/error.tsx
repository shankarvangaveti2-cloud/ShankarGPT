"use client";

import Link from "next/link";
import { RotateCw } from "lucide-react";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="status-page">
      <section className="status-card" role="alert">
        <div className="welcome-brand">
          <span className="welcome-brand-mark" aria-hidden="true">
            S
          </span>
          <span className="welcome-brand-name">ShankarGPT</span>
        </div>
        <h1>Something went wrong</h1>
        <p>
          An unexpected problem interrupted this view. Your locally saved
          conversations remain safely stored in this browser.
        </p>
        <div className="status-actions">
          <button
            type="button"
            className="folder-save-button"
            onClick={() => reset()}
          >
            <RotateCw size={15} /> Try again
          </button>
          <Link href="/" className="setting-action status-link">
            Return home
          </Link>
        </div>
      </section>
    </main>
  );
}
