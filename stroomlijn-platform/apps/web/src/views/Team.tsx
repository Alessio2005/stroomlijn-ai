import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import {
  ApiError,
  createInvitation,
  fetchInvitations,
  fetchTeam,
  revokeInvitation,
  type Invitation,
  type TeamMember,
} from '../api.js';
import { useToast } from '../components/toast.js';
import { Card, Empty, Spinner, formatDateTime } from '../components/ui.js';

/**
 * Teambeheer: wie er in de omgeving zit en wie er is uitgenodigd.
 *
 * De uitnodiging is bewust de enige weg naar binnen. De oudere route waarbij een
 * beheerder zelf een wachtwoord verzint bestaat nog in de API, maar staat hier
 * niet: dan kent de beheerder het wachtwoord van zijn collega, en moet dat ook
 * nog over een tweede kanaal doorgegeven worden.
 */

const ROLE_LABEL: Readonly<Record<string, string>> = {
  owner: 'Eigenaar',
  admin: 'Beheerder',
  member: 'Medewerker',
  viewer: 'Meekijker',
};

const ROLE_HINT: Readonly<Record<string, string>> = {
  admin: 'Mag alles, inclusief teamleden en koppelingen beheren.',
  member: 'Mag workflows en goedkeuringen beheren, maar geen teamleden.',
  viewer: 'Mag alleen meekijken.',
};

const INVITATION_STATUS: Readonly<Record<Invitation['status'], { label: string; className: string }>> = {
  pending: { label: 'Open', className: 'badge warn' },
  accepted: { label: 'Geaccepteerd', className: 'badge ok' },
  revoked: { label: 'Ingetrokken', className: 'badge' },
  expired: { label: 'Verlopen', className: 'badge danger' },
};

export function Team(): JSX.Element {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [email, setEmail] = useState('');
  const [role, setRole] = useState('member');

  const team = useQuery<readonly TeamMember[]>({ queryKey: ['team'], queryFn: fetchTeam });
  const invitations = useQuery<readonly Invitation[]>({ queryKey: ['invitations'], queryFn: fetchInvitations });

  const invite = useMutation({
    mutationFn: createInvitation,
    onSuccess: (result) => {
      setEmail('');
      void queryClient.invalidateQueries({ queryKey: ['invitations'] });
      // Of de mail écht aankwam is hier wél zichtbaar: mislukt de verzending,
      // dan moet de beheerder het weten en zelf actie ondernemen.
      if (result.delivery === 'sent') {
        toast.success('De uitnodiging is verstuurd.');
      } else {
        toast.error(
          'De uitnodiging staat klaar, maar de e-mail is niet verzonden.',
          result.deliveryError ?? 'Neem contact op met uw collega via een ander kanaal.',
        );
      }
    },
    onError: (caught: unknown) => {
      toast.error(caught instanceof ApiError ? caught.message : 'Uitnodigen is niet gelukt.');
    },
  });

  const withdraw = useMutation({
    mutationFn: revokeInvitation,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['invitations'] });
      toast.success('De uitnodiging is ingetrokken.');
    },
    onError: (caught: unknown) => {
      toast.error(caught instanceof ApiError ? caught.message : 'Intrekken is niet gelukt.');
    },
  });

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (email.trim() === '') return;
    invite.mutate({ email: email.trim(), role });
  }

  const openInvitations = (invitations.data ?? []).filter((entry) => entry.status === 'pending');
  const history = (invitations.data ?? []).filter((entry) => entry.status !== 'pending');

  return (
    <>
      <Card title="Collega uitnodigen" subtitle="Uw collega kiest zelf een wachtwoord; u krijgt het niet te zien.">
        <form onSubmit={submit}>
          <div className="field-row">
            <div className="field">
              <label htmlFor="invite-email">E-mailadres</label>
              <input
                id="invite-email"
                type="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="collega@bedrijf.nl"
              />
            </div>
            <div className="field">
              <label htmlFor="invite-role">Rol</label>
              <select id="invite-role" value={role} onChange={(event) => setRole(event.target.value)}>
                <option value="admin">Beheerder</option>
                <option value="member">Medewerker</option>
                <option value="viewer">Meekijker</option>
              </select>
            </div>
          </div>
          <p className="muted" style={{ margin: '-4px 0 14px', fontSize: 12 }}>{ROLE_HINT[role]}</p>
          <button type="submit" className="btn primary" disabled={invite.isPending}>
            {invite.isPending ? <Spinner /> : 'Uitnodiging versturen'}
          </button>
        </form>
      </Card>

      <Card title="Openstaande uitnodigingen" padded={openInvitations.length === 0}>
        {invitations.isLoading ? (
          <Spinner />
        ) : openInvitations.length === 0 ? (
          <Empty title="Geen openstaande uitnodigingen">
            Iedereen die u heeft uitgenodigd, heeft de uitnodiging al afgehandeld.
          </Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>E-mailadres</th>
                  <th>Rol</th>
                  <th>Verloopt</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {openInvitations.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.email}</td>
                    <td>{ROLE_LABEL[entry.role] ?? entry.role}</td>
                    <td>{formatDateTime(entry.expiresAt)}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn small"
                        disabled={withdraw.isPending}
                        onClick={() => withdraw.mutate(entry.id)}
                      >
                        Intrekken
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Teamleden" padded={(team.data ?? []).length === 0}>
        {team.isLoading ? (
          <Spinner />
        ) : (team.data ?? []).length === 0 ? (
          <Empty title="Nog geen teamleden">U bent voorlopig de enige in deze omgeving.</Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Naam</th>
                  <th>E-mailadres</th>
                  <th>Rol</th>
                  <th>Laatst ingelogd</th>
                </tr>
              </thead>
              <tbody>
                {(team.data ?? []).map((member) => (
                  <tr key={member.id}>
                    <td>{member.displayName === '' ? '—' : member.displayName}</td>
                    <td>{member.email}</td>
                    <td>
                      {ROLE_LABEL[member.role] ?? member.role}
                      {member.status !== 'active' && <span className="badge danger" style={{ marginLeft: 8 }}>Gedeactiveerd</span>}
                    </td>
                    <td>{member.lastLoginAt === null ? 'Nooit' : formatDateTime(member.lastLoginAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {history.length > 0 && (
        <Card title="Eerdere uitnodigingen" padded={false}>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>E-mailadres</th>
                  <th>Rol</th>
                  <th>Status</th>
                  <th>Verstuurd</th>
                </tr>
              </thead>
              <tbody>
                {history.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.email}</td>
                    <td>{ROLE_LABEL[entry.role] ?? entry.role}</td>
                    <td>
                      <span className={INVITATION_STATUS[entry.status].className}>
                        {INVITATION_STATUS[entry.status].label}
                      </span>
                    </td>
                    <td>{formatDateTime(entry.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
