import Link from 'next/link';

export const metadata = {
  title: 'Privacy Notice | Labco Inventory',
  robots: { index: false, follow: false },
};

export default function PrivacyPage() {
  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-6 py-12 space-y-6 text-slate-800">
      <div className="space-y-1 border-b border-slate-200 pb-4">
        <h1 className="text-2xl font-bold text-slate-900">Privacy Notice</h1>
        <p className="text-xs text-slate-500">Labco Instruments Pvt. Ltd. — Internal Operations System</p>
      </div>

      <section className="space-y-2 text-sm leading-relaxed text-slate-700">
        <h2 className="text-base font-semibold text-slate-900">Data We Collect</h2>
        <p>
          This system stores business account information (username, role, assigned warehouse or project, optional contact details), login activity, and inventory operation records required to run and audit stock workflows.
        </p>
      </section>

      <section className="space-y-2 text-sm leading-relaxed text-slate-700">
        <h2 className="text-base font-semibold text-slate-900">Cookies</h2>
        <p>
          Only one essential sign-in cookie is used to keep your session secure. This app does not use advertising or third-party tracking cookies.
        </p>
      </section>

      <section className="space-y-2 text-sm leading-relaxed text-slate-700">
        <h2 className="text-base font-semibold text-slate-900">Retention &amp; Account Changes</h2>
        <p>
          Inventory and approval history is retained permanently for operational accountability. Accounts are disabled rather than erased when a user leaves. Contact your Super Admin for access updates or data inquiries.
        </p>
      </section>

      <div className="pt-4 border-t border-slate-200">
        <Link href="/login" className="text-xs font-semibold text-blue-600 hover:underline">
          ← Back to Sign In
        </Link>
      </div>
    </main>
  );
}
