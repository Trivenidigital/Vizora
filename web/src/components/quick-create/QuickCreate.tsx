'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Library, Search, Trash2, X } from 'lucide-react';
import { useAuth } from '@/lib/hooks/useAuth';
import {
  catalog,
  Currency,
  Flyer,
  groceries,
  restaurants,
  startFlyer,
} from './catalog';
import { getDrafts, deleteDraft } from './drafts';
import { Card, useFlyerCurrency } from './Preview';
import Editor from './Editor';
import styles from './quick.module.css';

const sections = { All: catalog, Restaurants: restaurants, Grocery: groceries };
type Section = keyof typeof sections | 'Drafts';

export default function QuickCreate({
  design,
  resume,
}: {
  design?: string;
  resume: boolean;
}) {
  const { user, loading } = useAuth();
  if (loading) return <p role="status">Opening Quick Create…</p>;
  const canCreate = user?.role === 'admin' || user?.role === 'manager';
  if (!user || (design && !canCreate)) {
    return (
      <div className={styles.root}>
        <p>Ask an administrator or manager to create flyers.</p>
        <Link href="/dashboard/templates">Return to templates</Link>
      </div>
    );
  }
  const scope = user.organizationId + ':' + user.id;
  return (
    <Workspace
      key={scope + ':' + canCreate}
      canCreate={canCreate}
      scope={scope}
      brand={user.organization?.name || ''}
      design={design}
      resume={resume}
    />
  );
}

function Workspace({
  canCreate,
  scope,
  brand,
  design,
  resume,
}: {
  canCreate: boolean;
  scope: string;
  brand: string;
  design?: string;
  resume: boolean;
}) {
  const [section, setSection] = useState<Section>('All');
  const [group, setGroup] = useState('');
  const [query, setQuery] = useState('');
  const { currency, changeCurrency } = useFlyerCurrency(scope);
  const [drafts, setDrafts] = useState<Flyer[]>();
  const [error, setError] = useState('');
  const [remove, setRemove] = useState('');
  useEffect(() => {
    let active = true;
    if (canCreate && (!design || resume)) {
      getDrafts(scope)
        .then((list) => {
          if (active) setDrafts(list);
        })
        .catch(() => {
          if (active) {
            setDrafts([]);
            setError(
              'Drafts on this browser are unavailable. You can still download or save a flyer to Content.',
            );
          }
        });
    }
    return () => {
      active = false;
    };
  }, [scope, design, resume, canCreate]);
  const source = section === 'Drafts' ? [] : sections[section];
  const groups = Array.from(new Set(source.map((t) => t.group)));
  const cards = useMemo(
    () =>
      section === 'Drafts'
        ? drafts || []
        : sections[section].map((t) =>
            startFlyer(
              t,
              t.industry === 'Restaurant' ? 'Tamarind Kitchen' : 'Mogra Foods',
              currency,
            ),
          ),
    [currency, section, drafts],
  );
  const filtered = cards.filter(
    (t) =>
      (!group || t.group === group) &&
      [t.title, t.line, t.industry, t.group, ...t.items.map((x) => x.name)]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  if (design) {
    const template = catalog.find((t) => t.id === design);
    const current = resume ? drafts?.find((t) => t.id === design) : undefined;
    if (resume && !drafts) return <p role="status">Opening draft…</p>;
    if (!template || (resume && !current))
      return (
        <div className={styles.root}>
          <p>This design is unavailable.</p>
          <Link className={styles.secondary} href="/dashboard/templates">
            All templates
          </Link>
        </div>
      );
    return (
      <Editor
        key={design + (resume ? 'draft' : 'new')}
        template={template}
        scope={scope}
        brand={brand}
        currency={currency}
        draft={current}
        changeCurrency={changeCurrency}
      />
    );
  }
  async function discard(id: string) {
    try {
      await deleteDraft(scope, id);
      setDrafts((list) => list?.filter((d) => d.id !== id));
      setRemove('');
    } catch {
      setError('Could not remove this draft. Try again.');
    }
  }
  return (
    <div className={styles.root}>
      <div className={styles.top}>
        <div>
          <h1>Quick Create</h1>
          <p>
            {catalog.length} flyers for Indian restaurants and grocery stores.
          </p>
        </div>
        <div className={styles.tools}>
          <label className={styles.search}>
            <Search size={17} />
            <input
              aria-label="Search flyers"
              placeholder="Search biryani, rice, Diwali…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button onClick={() => setQuery('')} aria-label="Clear search">
                <X size={16} />
              </button>
            )}
          </label>
          {section !== 'Drafts' && (
            <select
              aria-label="Currency"
              value={currency}
              onChange={(e) => changeCurrency(e.target.value as Currency)}
            >
              <option value="INR">₹ INR</option>
              <option value="USD">$ USD</option>
            </select>
          )}
          <Link
            href="/dashboard/templates/library"
            className={styles.secondary}
          >
            <Library size={16} aria-hidden="true" /> Classic library
          </Link>
        </div>
      </div>
      <div className={styles.filterBar}>
        <div
          className={styles.tabs}
          role="group"
          aria-label="Template collection"
        >
          {(['All', 'Restaurants', 'Grocery', 'Drafts'] as const)
            .filter((name) => canCreate || name !== 'Drafts')
            .map((name) => (
              <button
                key={name}
                aria-pressed={section === name}
                onClick={() => {
                  setSection(name);
                  setGroup('');
                  setQuery('');
                  setRemove('');
                }}
              >
                {name}
                <small>
                  {name === 'Drafts' ? drafts?.length : sections[name].length}
                </small>
              </button>
            ))}
        </div>
        {section !== 'Drafts' && (
          <select
            value={group}
            aria-label="Occasion or category"
            onChange={(e) => setGroup(e.target.value)}
          >
            <option value="">All categories</option>
            {groups.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {!canCreate && (
        <p>
          View only. An administrator or manager can customize these flyers.
        </p>
      )}
      {section === 'Drafts' && (
        <p>One editable draft per template, saved on this browser.</p>
      )}
      <div className={styles.grid}>
        {filtered.map((f) =>
          section !== 'Drafts' ? (
            <Card key={f.id} flyer={f} readOnly={!canCreate} />
          ) : (
            <div key={f.id}>
              <Card draft flyer={f} />
              {remove === f.id ? (
                <div className={styles.tools}>
                  <button onClick={() => discard(f.id)}>Delete draft</button>
                  <button onClick={() => setRemove('')}>Cancel</button>
                </div>
              ) : (
                <button className={styles.back} onClick={() => setRemove(f.id)}>
                  <Trash2 size={14} /> Remove draft
                </button>
              )}
            </div>
          ),
        )}
      </div>
      {!filtered.length && (
        <p role="status">
          {section === 'Drafts' && !drafts?.length
            ? 'Save a draft in the editor to return to it here.'
            : 'No matching flyers. Try a different category or search.'}
        </p>
      )}
    </div>
  );
}
