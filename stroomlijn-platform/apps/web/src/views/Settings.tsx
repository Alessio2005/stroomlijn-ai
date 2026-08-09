import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, renameTenant, type MeResponse } from '../api.js';
import { useToast } from '../components/toast.js';
import { Card, Spinner } from '../components/ui.js';

/**
 * Instellingen van de omgeving.
 *
 * Bewust klein. Alles wat al ergens anders een eigen scherm heeft — teamleden,
 * tweefactorauthenticatie, koppelingen, abonnement — staat hier niet nóg een
 * keer, maar wordt aangewezen. Twee plekken waar hetzelfde te wijzigen is,
 * betekent één plek waar je vergeet te kijken.
 */

export function Settings(props: { onNavigate: (path: string) => void }): JSX.Element {
  const toast = useToast();
  const queryClient = useQueryClient();

  const me = useQuery({ queryKey: ['me'], queryFn: () => api<MeResponse>('/api/auth/me') });
  const [name, setName] = useState('');

  useEffect(() => {
    if (me.data?.tenant?.name !== undefined) setName(me.data.tenant.name);
  }, [me.data]);

  const save = useMutation({
    mutationFn: () => renameTenant(name.trim()),
    onSuccess: (tenant) => {
      toast.success('De naam is gewijzigd', `Deze omgeving heet nu "${tenant.name}".`);
      void queryClient.invalidateQueries({ queryKey: ['me'] });
    },
    onError: (caught) => toast.fromError(caught, 'De naam kon niet gewijzigd worden.'),
  });

  const tenant = me.data?.tenant ?? null;
  const canEdit = me.data?.role === 'owner' || me.data?.role === 'admin';

  if (me.isPending) {
    return (
      <Card title="Instellingen">
        <Spinner />
      </Card>
    );
  }

  return (
    <>
      <Card title="Deze omgeving" subtitle="De naam die u en uw team overal in het dashboard terugzien">
        <div className="field">
          <label htmlFor="tenant-name">Naam van de organisatie</label>
          <input
            id="tenant-name"
            value={name}
            disabled={!canEdit}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="tenant-slug">Kenmerk</label>
          <input id="tenant-slug" value={tenant?.slug ?? ''} readOnly />
          <p className="field-hint">
            Dit kenmerk staat in adressen en verwijzingen die al bij uw leveranciers bekend zijn en verandert daarom
            niet mee met de naam.
          </p>
        </div>

        {canEdit ? (
          <button
            type="button"
            className="btn primary"
            disabled={save.isPending || name.trim() === '' || name.trim() === tenant?.name}
            onClick={() => save.mutate()}
          >
            {save.isPending ? <Spinner /> : 'Naam opslaan'}
          </button>
        ) : (
          <p className="small muted" style={{ marginBottom: 0 }}>
            Alleen een eigenaar of beheerder kan dit wijzigen.
          </p>
        )}
      </Card>

      <Card title="Waar staat de rest?" subtitle="Alles wat u kunt instellen, op de plek waar het thuishoort">
        <ul className="settings-links">
          <li>
            <button type="button" className="link" onClick={() => props.onNavigate('/team')}>
              Team en uitnodigingen
            </button>
            <span>Wie er meekijkt, wie er mag wijzigen, en wie er nog moet accepteren.</span>
          </li>
          <li>
            <button type="button" className="link" onClick={() => props.onNavigate('/beveiliging')}>
              Beveiliging
            </button>
            <span>Uw wachtwoord, tweefactorauthenticatie en herstelcodes.</span>
          </li>
          <li>
            <button type="button" className="link" onClick={() => props.onNavigate('/koppelingen')}>
              Koppelingen en geheimen
            </button>
            <span>Boekhouding, betalingen en de webhook-adressen van uw leveranciers.</span>
          </li>
          <li>
            <button type="button" className="link" onClick={() => props.onNavigate('/facturatie')}>
              Abonnement en verbruik
            </button>
            <span>Uw pakket, wat u deze periode heeft verbruikt en uw facturen.</span>
          </li>
          <li>
            <button type="button" className="link" onClick={() => props.onNavigate('/activiteit')}>
              Activiteit
            </button>
            <span>Wie wat wanneer heeft gewijzigd in dit account.</span>
          </li>
          <li>
            <button type="button" className="link" onClick={() => props.onNavigate('/systeem')}>
              Systeemstatus
            </button>
            <span>Of het platform, de database en de motor het doen.</span>
          </li>
        </ul>
      </Card>
    </>
  );
}
