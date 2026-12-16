'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Check, ChevronRight, Copy, Shield, UserCheck } from 'lucide-react';
import { formatUgx } from '@famsaving/engine';
import { AppShell } from '@/components/AppShell';
import { GroupSubNav } from '@/components/GroupSubNav';
import { ListSkeleton } from '@/components/Skeleton';
import { StatusBadge } from '@/components/StatusBadge';
import { useToast } from '@/components/Toast';
import { useTreasurerOverview } from '@/lib/use-treasurer';

export default function MembersAdminPage() {
  const { data, loading, reload } = useTreasurerOverview();
  const { showToast } = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const approveMember = async (membershipId: string, name: string) => {
    setBusyId(membershipId);
    try {
      const res = await fetch(`/api/treasurer/members/${membershipId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'active' }),
      });
      if (res.ok) {
        showToast({ message: `${name} is now active.` });
        await reload();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handlePromote = async (membershipId: string, action: 'propose' | 'confirm', name: string) => {
    setBusyId(membershipId);
    try {
      const res = await fetch(`/api/treasurer/members/${membershipId}/promote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast({ message: json.error ?? 'Could not update role.', tone: 'danger' });
        return;
      }
      showToast({
        message: json.promoted
          ? `${name} is now a treasurer.`
          : `Proposed ${name} as treasurer. A second treasurer must confirm.`,
      });
      await reload();
    } finally {
      setBusyId(null);
    }
  };

  if (loading || !data) {
    return (
      <AppShell session={null} wide>
        <ListSkeleton rows={6} />
      </AppShell>
    );
  }

  const { session, members, verificationQueue, loanRequests, fiscalYear } = data;
  const pendingJoins = members.filter((m) => m.status === 'pending');
  const activeOrLeft = members.filter((m) => m.status !== 'pending');
  const inviteLink =
    typeof window !== 'undefined'
      ? `${window.location.origin}/signup?invite=${session.inviteCode}`
      : `/signup?invite=${session.inviteCode}`;

  return (
    <AppShell session={session} wide>
      <GroupSubNav
        session={session}
        pendingCount={verificationQueue.length}
        pendingLoansCount={loanRequests.filter((r) => r.status === 'pending').length}
        pendingJoinsCount={pendingJoins.length}
        onYearChange={reload}
      />

      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="title text-[var(--ink)]">Members</h1>
        </div>

        {/* Invite Link Card */}
        <section className="fs-card flex flex-wrap items-center justify-between gap-4 p-4">
          <div>
            <span className="label text-[var(--ink-muted)]">Invite code</span>
            <p className="heading text-[var(--green-700)]">{session.inviteCode}</p>
            <p className="small text-[var(--ink-muted)]">
              Share this invite link on WhatsApp so family members can join.
            </p>
          </div>
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(inviteLink).catch(() => undefined);
              setCopied(true);
              showToast({ message: 'Invite link copied.' });
              setTimeout(() => setCopied(false), 2500);
            }}
            className="btn-secondary"
          >
            {copied ? <Check className="h-4 w-4 text-[var(--green-700)]" /> : <Copy className="h-4 w-4" />}
            {copied ? 'Copied link' : 'Copy invite link'}
          </button>
        </section>

        {/* Pending Joins */}
        {pendingJoins.length > 0 && (
          <section className="space-y-3">
            <h2 className="heading text-[var(--ink)]">Waiting for approval ({pendingJoins.length})</h2>
            <div className="fs-card divide-y divide-[var(--line)]">
              {pendingJoins.map((m) => (
                <div key={m.membershipId} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div>
                    <p className="body-strong text-[var(--ink)]">{m.name}</p>
                    <p className="small text-[var(--ink-muted)]">
                      {m.phone} · Commitment {formatUgx(m.monthlyCommitment)}/month
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === m.membershipId}
                    onClick={() => approveMember(m.membershipId, m.name)}
                    className="btn-primary"
                  >
                    <UserCheck className="h-4 w-4" strokeWidth={1.75} />
                    Approve join
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Active & Left Members */}
        <section className="fs-card divide-y divide-[var(--line)]">
          {activeOrLeft.map((m) => {
            const proposedByMe = m.promotionProposedBy === session.profileId;
            const proposedByOther = Boolean(m.promotionProposedBy && !proposedByMe);
            return (
              <div
                key={m.membershipId}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/group/members/${m.membershipId}`}
                      className="body-strong text-[var(--green-700)] hover:underline"
                    >
                      {m.name}
                    </Link>
                    {m.role === 'treasurer' && <StatusBadge status="Verified" />}
                    {m.role === 'treasurer' && (
                      <span className="label text-[var(--green-700)]">Treasurer</span>
                    )}
                    {m.status === 'left' && <StatusBadge status="Left" />}
                  </div>
                  <p className="small text-[var(--ink-muted)]">
                    {m.phone} · {formatUgx(m.monthlyCommitment)}/month · Saved {formatUgx(m.savingsTotal)}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {fiscalYear.status !== 'closed' && m.status === 'active' && m.role === 'member' && (
                    <>
                      {proposedByOther ? (
                        <button
                          type="button"
                          disabled={busyId === m.membershipId}
                          onClick={() => handlePromote(m.membershipId, 'confirm', m.name)}
                          className="btn-primary text-[14px]"
                        >
                          <Shield className="h-4 w-4" strokeWidth={1.75} />
                          Confirm treasurer
                        </button>
                      ) : proposedByMe ? (
                        <span className="small rounded-[8px] bg-[var(--gold-50)] px-2.5 py-1.5 font-semibold text-[var(--gold-ink)]">
                          Needs 2nd treasurer
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === m.membershipId}
                          onClick={() => handlePromote(m.membershipId, 'propose', m.name)}
                          className="btn-secondary text-[14px]"
                        >
                          Make treasurer
                        </button>
                      )}
                    </>
                  )}
                  <Link
                    href={`/group/members/${m.membershipId}`}
                    aria-label={`Inspect ${m.name}`}
                    className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink-muted)] hover:bg-[var(--cream)] hover:text-[var(--ink)]"
                  >
                    <ChevronRight className="h-5 w-5" strokeWidth={1.75} />
                  </Link>
                </div>
              </div>
            );
          })}
        </section>
      </div>
    </AppShell>
  );
}
