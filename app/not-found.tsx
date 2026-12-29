import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import ShankarLogo from "@/components/ShankarLogo";

export default function NotFound() {
  return (
    <main className="status-page">
      <section className="status-card">
        <div className="welcome-brand">
          <ShankarLogo size={30} />
          <span className="welcome-brand-name">ShankarGPT</span>
        </div>
        <p className="status-code">404</p>
        <h1>Page not found</h1>
        <p>
          The page you are looking for does not exist or may have moved.
        </p>
        <div className="status-actions">
          <Link href="/" className="folder-save-button status-link">
            <ArrowLeft size={15} /> Back to ShankarGPT
          </Link>
        </div>
      </section>
    </main>
  );
}
