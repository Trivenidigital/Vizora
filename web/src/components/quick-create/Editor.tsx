'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Check,
  Download,
  ImagePlus,
  Plus,
  Save,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import DisplayPickerModal from '@/components/template-editor/DisplayPickerModal';
import {
  Currency,
  Flyer,
  Format,
  formats,
  Item,
  Palette,
  palettes,
  Photo,
  photos,
  QUICK_PATH,
  startFlyer,
  Template,
  validate,
} from './catalog';
import { saveDraft } from './drafts';
import { exportImage, resizeUpload } from './render';
import { Preview } from './Preview';
import styles from './quick.module.css';

interface Props {
  scope: string;
  brand: string;
  template: Template;
  draft?: Flyer;
  currency: Currency;
  changeCurrency: (currency: Currency) => void;
}
export default function Editor({
  scope,
  brand,
  template,
  draft,
  currency,
  changeCurrency,
}: Props) {
  const [flyer, setFlyer] = useState(
    () => draft ?? startFlyer(template, brand.slice(0, 48), currency),
  );
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saved, setSaved] = useState('');
  const [picker, setPicker] = useState(false);
  const [edited, setEdited] = useState(false);
  const uploadLock = useRef(false);
  const multi = template.items.length > 1;
  const validation = validate(flyer);
  const money = flyer.currency;
  useEffect(() => {
    if (!edited) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [edited]);
  // The currency preference loads after hydration. Restored drafts keep their original currency.
  useEffect(() => {
    if (!draft) setFlyer((current) => ({ ...current, currency }));
  }, [currency, draft]);
  function edit(changes: Partial<Flyer>) {
    setFlyer((current) => ({ ...current, ...changes }));
    setSaved('');
    setNotice('');
    setError('');
    setEdited(true);
  }
  function updateRow(index: number, changes: Partial<Item>) {
    edit({
      items: flyer.items.map((row, i) =>
        i === index ? { ...row, ...changes } : row,
      ),
    });
  }
  function addRow() {
    const row =
      template.items.find(
        (t) => !flyer.items.some((item) => item.name === t.name),
      ) || template.items[0];
    edit({
      items: [
        ...flyer.items,
        {
          ...row,
          name: flyer.items.some((item) => item.name === row.name)
            ? 'New item'
            : row.name,
        },
      ],
    });
  }
  async function run(action: string, work: () => Promise<void>) {
    if (uploadLock.current) return;
    uploadLock.current = true;
    setBusy(action);
    setNotice('');
    setError('');
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Please try again.');
    } finally {
      uploadLock.current = false;
      setBusy('');
    }
  }
  function upload(file: File | undefined, index?: number) {
    if (!file) return;
    void run('Preparing image', async () => {
      const data = await resizeUpload(file, index === undefined);
      if (index === undefined) edit({ logo: data });
      else updateRow(index, { image: data });
    });
  }
  function localDraft() {
    void run('Saving draft', async () => {
      try {
        await saveDraft(scope, flyer);
      } catch {
        throw new Error(
          'Draft could not be stored on this browser. Download the flyer or save it to Content.',
        );
      }
      setEdited(false);
      setNotice(
        'Draft saved on this browser. Find it under Quick Create → Drafts.',
      );
    });
  }
  function download() {
    void run('Preparing PNG', async () => {
      const file = await exportImage(flyer);
      const url = URL.createObjectURL(file);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = file.name;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setNotice('PNG ready. Save a draft to keep an editable copy.');
    });
  }
  async function saveContent() {
    if (saved) return saved;
    const file = await exportImage(flyer);
    const result = await apiClient.createContent({
      type: 'image',
      title: flyer.title.trim(),
      file,
    });
    if (!result.id)
      throw new Error(
        'Could not confirm the upload. Check Content before trying again.',
      );
    setSaved(result.id);
    setEdited(false);
    return result.id;
  }
  async function publish(ids: string[]) {
    if (!ids.length) return;
    await run('Sending flyer', async () => {
      try {
        const id = await saveContent();
        const results = await Promise.allSettled(
          ids.map((screen) => apiClient.pushContentToDisplay(screen, id, 5)),
        );
        const sent = results.filter(
          (result) =>
            result.status === 'fulfilled' && result.value.success !== false,
        ).length;
        if (sent !== ids.length)
          throw new Error(
            'Saved to Content. ' +
              sent +
              ' of ' +
              ids.length +
              ' pushes accepted. Check screen connections and publishing permissions.',
          );
        setNotice(
          'Sent to ' +
            sent +
            (sent === 1 ? ' screen' : ' screens') +
            ' for five minutes.',
        );
      } finally {
        setPicker(false);
      }
    });
  }
  const back = (
    <Link
      href={QUICK_PATH}
      className={styles.back}
      onClick={(e) => {
        if (
          edited &&
          !window.confirm('Leave without saving the editable draft?')
        )
          e.preventDefault();
      }}
    >
      <ArrowLeft size={16} /> All templates
    </Link>
  );
  return (
    <div className={styles.root}>
      {back}
      <div className={styles.top}>
        <div>
          <h1>
            {multi
              ? flyer.industry === 'Grocery'
                ? 'Weekly flyer'
                : 'Menu board'
              : 'Quick flyer'}
          </h1>
          <p>
            {flyer.industry} · {template.title}
          </p>
        </div>
        <div className={styles.tools}>
          <button
            className={styles.secondary}
            disabled={!!busy || !!validation}
            onClick={localDraft}
          >
            <Save size={16} /> Save draft
          </button>
          <button
            className={styles.secondary}
            disabled={!!busy || !!validation}
            onClick={download}
          >
            <Download size={16} /> Download PNG
          </button>
        </div>
      </div>
      <div className={styles.workspace}>
        <section className={styles.preview} aria-label="Flyer preview">
          <div className={styles.bar}>
            <strong>Live preview</strong>
            <div
              role="group"
              className={styles.segment}
              aria-label="Flyer size"
            >
              {(Object.keys(formats) as Format[]).map((f) => (
                <button
                  key={f}
                  disabled={!!busy}
                  aria-pressed={flyer.format === f}
                  onClick={() => edit({ format: f })}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>
          <div className={styles.mat} data-format={flyer.format}>
            <Preview flyer={flyer} />
          </div>
          <div className={styles.bar}>
            <div
              className={styles.swatches}
              role="group"
              aria-label="Color theme"
            >
              {(Object.keys(palettes) as Palette[]).map((name) => (
                <button
                  key={name}
                  aria-label={name}
                  title={name}
                  disabled={!!busy}
                  aria-pressed={flyer.palette === name}
                  onClick={() => edit({ palette: name })}
                >
                  <span
                    style={{
                      background: palettes[name][0],
                      color: palettes[name][1],
                    }}
                  >
                    {flyer.palette === name && <Check size={15} />}
                  </span>
                </button>
              ))}
            </div>
            <small>{formats[flyer.format].join(' × ')} px</small>
          </div>
          <div className={styles.actions}>
            <button
              className={styles.primary}
              disabled={!!busy || !!validation || !!saved}
              onClick={() =>
                run('Saving flyer', async () => {
                  await saveContent();
                  setNotice('Saved to your content library.');
                })
              }
            >
              {saved ? <Check size={17} /> : <Upload size={17} />}
              {saved ? 'Saved to Content' : 'Save to Content'}
            </button>
            <button
              className={styles.secondary}
              disabled={!!busy || !!validation}
              onClick={() => setPicker(true)}
            >
              <Send size={16} /> Push to screens
            </button>
          </div>
          <div aria-live="polite" className={styles.feedback}>
            {validation || error ? (
              <p role="alert">{validation || error}</p>
            ) : (
              <p role="status">{busy ? busy + '…' : notice}</p>
            )}
            {saved && <Link href="/dashboard/content">Open Content →</Link>}
          </div>
        </section>
        <fieldset className={styles.form} disabled={!!busy}>
          <div className={styles.bar}>
            <h2>Quick edit</h2>
            <select
              aria-label="Currency"
              value={money}
              onChange={(e) => {
                const next = e.target.value as Currency;
                edit({ currency: next });
                changeCurrency(next);
              }}
            >
              <option value="INR">₹ INR</option>
              <option value="USD">$ USD</option>
            </select>
          </div>
          <label>
            {multi ? 'Board title' : 'Item name'}
            <input
              value={flyer.title}
              maxLength={44}
              onChange={(e) => edit({ title: e.target.value })}
            />
          </label>
          <label>
            Offer line
            <input
              value={flyer.line}
              maxLength={65}
              onChange={(e) => edit({ line: e.target.value })}
            />
          </label>
          {flyer.items.map((row, i) => (
            <div className={styles.row} key={i}>
              {multi && (
                <div className={styles.bar}>
                  <label>
                    Item {i + 1}
                    <input
                      value={row.name}
                      maxLength={32}
                      onChange={(e) => updateRow(i, { name: e.target.value })}
                    />
                  </label>
                  <button
                    className={styles.mini}
                    disabled={flyer.items.length <= 2}
                    aria-label={'Remove ' + row.name}
                    onClick={() =>
                      edit({
                        items: flyer.items.filter((_, index) => index !== i),
                      })
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              )}
              <div className={styles.pair}>
                <label>
                  Price ({money === 'USD' ? '$' : '₹'})
                  <input
                    inputMode="decimal"
                    value={row.prices[money]}
                    maxLength={9}
                    onChange={(e) =>
                      updateRow(i, {
                        prices: { ...row.prices, [money]: e.target.value },
                      })
                    }
                  />
                </label>
                <label>
                  Unit
                  <input
                    value={row.units[money]}
                    placeholder="Optional"
                    maxLength={14}
                    list="flyer-units"
                    onChange={(e) =>
                      updateRow(i, {
                        units: { ...row.units, [money]: e.target.value },
                      })
                    }
                  />
                </label>
              </div>
              {(!multi || i === 0 || flyer.layout === 'tiles') && (
                <div className={styles.bar}>
                  <label>
                    Product photo
                    <select
                      value={row.image ? 'custom' : row.photo}
                      onChange={(e) =>
                        updateRow(i, {
                          photo: e.target.value as Photo,
                          image: undefined,
                        })
                      }
                    >
                      {row.image && (
                        <option value="custom" disabled>
                          My photo
                        </option>
                      )}
                      {Object.entries(photos).map(([key, title]) => (
                        <option value={key} key={key}>
                          {title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={styles.file}>
                    <ImagePlus size={17} /> Upload
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      aria-label={'Upload photo ' + (i + 1)}
                      onChange={(e) => {
                        upload(e.target.files?.[0], i);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              )}
            </div>
          ))}
          <datalist id="flyer-units">
            {[
              'kg',
              'lb',
              'each',
              'plate',
              'bag',
              'box',
              'bunch',
              '500 g',
              '1 kg',
              '5 kg',
              '10 lb',
            ].map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
          {multi && flyer.items.length < (flyer.layout === 'tiles' ? 3 : 6) && (
            <button className={styles.secondary} onClick={addRow}>
              <Plus size={16} /> Add item
            </button>
          )}
          <div className={styles.bar}>
            <label>
              Business name
              <input
                value={flyer.brand}
                maxLength={48}
                onChange={(e) => edit({ brand: e.target.value })}
              />
            </label>
            {flyer.logo ? (
              <button
                className={styles.secondary}
                onClick={() => edit({ logo: undefined })}
              >
                Remove logo
              </button>
            ) : (
              <label className={styles.file}>
                <Plus size={16} /> Logo
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  aria-label="Add logo"
                  onChange={(e) => {
                    upload(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            )}
          </div>
          <p className={styles.hint}>
            Prices are examples. Check the offer and units before sharing. Each
            currency has its own prices.
          </p>
        </fieldset>
      </div>
      <DisplayPickerModal
        description="This saves the flyer to Content and displays it on the selected screens for five minutes."
        isOpen={picker}
        onClose={() => {
          if (!busy) setPicker(false);
        }}
        onConfirm={publish}
        loading={!!busy}
      />
    </div>
  );
}
