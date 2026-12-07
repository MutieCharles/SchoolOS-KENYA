import { KeyRound } from 'lucide-react';
import { resolveApiUrl } from '../api/client';
import { SCHOOL_SLUG_PATTERN } from '../school-slug';

interface SchoolLoginViewProps {
  schoolSlug?: string;
  error: string | null;
  available: boolean;
  demoAvailable: boolean;
}

export function SchoolLoginView({ schoolSlug, error, available, demoAvailable }: SchoolLoginViewProps) {
  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white text-slate-900 border border-slate-200 rounded-lg p-6 space-y-4">
        <div>
          <div className="text-xs font-mono text-emerald-700 font-semibold">SCHOOLOS KENYA</div>
          <h1 className="text-xl font-semibold text-slate-900 mt-1">Sign in to your school</h1>
        </div>
        <p className="text-sm text-slate-700 leading-relaxed">
          Enter your school or organisation code, then sign in with your school identity. Your membership and role are verified before access is granted.
        </p>
        {error && <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">{error}</div>}
        {!available && (
          <div role="status" className="p-3 bg-amber-50 border border-amber-200 rounded-md text-sm text-amber-900">
            School sign-in is not configured in this environment. A school link cannot be used to access the synthetic demo.
          </div>
        )}
        <form action={resolveApiUrl('/api/v1/auth/oidc/login')} method="get" className="flex flex-col gap-3">
          <label htmlFor="school-code" className="text-sm font-medium text-slate-800">School or organisation code</label>
          <input
            id="school-code"
            name="school"
            type="text"
            required
            maxLength={63}
            pattern={SCHOOL_SLUG_PATTERN}
            defaultValue={schoolSlug ?? ''}
            placeholder="e.g. acacia-ridge"
            autoComplete="off"
            aria-describedby="school-code-help"
            className="w-full rounded-md border border-slate-300 bg-white text-slate-900 px-3 py-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
          />
          <p id="school-code-help" className="text-sm text-slate-600">Use lowercase letters, numbers and hyphens. Ask your school administrator if you need the code.</p>
          <button type="submit" disabled={!available} className="inline-flex items-center justify-center gap-2 rounded-md bg-slate-900 text-white px-4 py-2.5 text-sm font-medium hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed">
            <KeyRound className="w-4 h-4" aria-hidden="true" />
            Continue with school identity
          </button>
        </form>
        {available && !schoolSlug && (
          <a href={resolveApiUrl('/api/v1/auth/oidc/login')} className="inline-block text-sm text-slate-700 underline hover:text-slate-900">Sign in without a school code</a>
        )}
        {demoAvailable && <a href="/" className="inline-block text-sm text-slate-700 underline hover:text-slate-900">Return to synthetic demo</a>}
      </div>
    </main>
  );
}
