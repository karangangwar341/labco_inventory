import Link from 'next/link';

export const metadata = {
  title: 'Terms of Use | Labco Inventory',
  robots: { index: false, follow: false },
};

export default function TermsPage() {
  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-6 py-12 space-y-6 text-slate-800">
      <div className="space-y-1 border-b border-slate-200 pb-4">
        <h1 className="text-2xl font-bold text-slate-900">Terms of Use</h1>
        <p className="text-xs text-slate-500">Labco Instruments Pvt. Ltd. — Authorized Personnel Only</p>
      </div>

      <section className="space-y-2 text-sm leading-relaxed text-slate-700">
        <h2 className="text-base font-semibold text-slate-900">Authorized Access</h2>
        <p>
          Access is limited to authorized Labco Instruments staff and assigned project administrators. Do not share your sign-in credentials with anyone else.
        </p>
      </section>

      <section className="space-y-2 text-sm leading-relaxed text-slate-700">
        <h2 className="text-base font-semibold text-slate-900">Accurate Records</h2>
        <p>
          All stock-ins, dispatches, receipts, and department issues must reflect actual physical quantities. Submitted requests and approvals are recorded with your account and timestamp.
        </p>
      </section>

      <section className="space-y-2 text-sm leading-relaxed text-slate-700">
        <h2 className="text-base font-semibold text-slate-900">Document Uploads &amp; Bill Scanning</h2>
        <p>
          Uploaded bills, indents, and spreadsheets are used only to assist data entry. You must verify all extracted quantities and items before submitting.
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
