import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, renameTenant, type MeResponse } from '../api.js';
import { useToast } from '../components/toast.js';
import { Section, SkeletonBlock, Spinner } from '../components/ui.js';

/**
 * Instellingen → Algemeen.
 *
 * Bewust klein. Alles wat een eigen onderwerp heeft — team, beveiliging,
 * abonnement, activiteit, systeemstatus — staat links in de subnavigatie en
 * niet nóg een keer op dit scherm.
 *
 * Hier stond daarvoor een lijst "Waar staat de rest?" met zes doorverwijzingen.
 * Die lijst was het bewijs dat de navigatie niet klopte: een scherm waarvan de
 * halve inhoud bestaat uit links naar buurschermen, bestaat omdat de buren
 * onvindbaar zijn. Nu ze naast elkaar staan, is de lijst overbodig.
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
      <Section padded={false}>
        <SkeletonBlock lines={3} label="De instellingen worden opgehaald" />
      </Section>
    );
  }

  return (
    <>
      <Section title="Deze omgeving" subtitle="De naam die u en uw team overal in het dashboard terugzien">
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
          <p className="small muted">Alleen een eigenaar of beheerder kan dit wijzigen.</p>
        )}
      </Section>

      {/*
        De enige doorverwijzing die overblijft. Koppelingen staat onder
        Automatisering en niet onder Beheer — het is geen instelling maar de
        motor zelf — en dat is precies waarom iemand hem hier zoekt.
      */}
      <Section title="Koppelingen staan elders" subtitle="Onder Automatisering, want ze doen het werk">
        <p className="small muted spaced">
          Uw boekhouding, betaalprovider en de webhook-adressen van uw leveranciers vindt u bij Koppelingen. Daar
          staan ook de opgeslagen geheimen.
        </p>
        <button type="button" className="btn" onClick={() => props.onNavigate('/koppelingen')}>
          Naar Koppelingen
        </button>
      </Section>
    </>
  );
}
