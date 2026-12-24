'use client';

import { useEffect, useState } from 'react';
import Link from '../../components/nav-link';
import { api, formatMoney, ListResponse, ProductCategory, Sector } from '../../lib/api';
import type { SettingsResponse } from '../../lib/settings';
import type { CatalogProduct as Product, TaxRuleOption } from '../../lib/types-catalog';
import { AppShell, buttonClass, Check, Field, Notice, panelClass, Select, secondaryButtonClass } from '../../components/app-shell';
import { Badge, Tabs, textareaClass, Toggle } from '../../components/ui';
import { fileToDataUrl } from '../../lib/image-resize';
import { ProductPricingTab } from '../../components/pricing/product-pricing';
import { ProductStockPanel } from '../../components/products/product-stock-panel';
import { ModelBanner, TemplatePicker } from '../../components/product-models/template-picker';
import { ModelRecipe, ModelSections } from '../../components/product-models/model-sections';
import { BASIC_TEMPLATE_KEY, attachTemplateGroups, findTemplate } from '../../lib/product-templates';
import { buildModelPayload, emptyModelForm, followBasePrice, isModelKey, modelBadge, modelBasePrice, modelFormFromState, validateModelForm, type IngredientOption, type ModelForm, type ModelKey, type ModelState } from '../../lib/product-models';

const emptyForm = {
  name: '', code: '', price: '', cost: '', sectorId: '', categoryId: '', barcode: '', favorite: false, soldByWeight: false, active: true,
  sendToScale: false, scaleCode: '', scaleDepartment: '', shelfLifeDays: '', scaleNotes: '', ncm: '', cest: '', taxRuleId: '',
  description: '', prepTimeMinutes: '', margin: '', gtin: '', measureUnit: 'UN', localOnly: false, isComponent: false,
  availableDigitalMenu: true, availableVirtualStore: true, availableWhatsappAi: true, availablePosTerminal: true,
  allowNotes: true, allowFreePrice: false, alwaysShowDescription: false, allowFractionalQuantity: false, pickupTicket: false, allowIngredientRemoval: false, allowIngredientSubstitution: false, packagingEnabled: false, packagingPrice: '', stockControlled: false, stockMin: '', initialStock: '', productType: 'FINISHED',
};
const measureUnits = [['UN', 'Unidade'], ['KG', 'Quilo'], ['G', 'Grama'], ['L', 'Litro'], ['ML', 'Mililitro'], ['CX', 'Caixa'], ['PCT', 'Pacote'], ['PORC', 'Porção']] as const;
type FormTab = 'data' | 'model' | 'recipe' | 'groups' | 'photo' | 'scale' | 'tax' | 'pricing';
const formTabs: { key: FormTab; label: string }[] = [{ key: 'data', label: 'Dados' }, { key: 'groups', label: 'Adicionais' }, { key: 'photo', label: 'Foto' }, { key: 'scale', label: 'Balança' }, { key: 'tax', label: 'Fiscal' }, { key: 'pricing', label: 'Custos e margens' }];
// Products made from a model (pastel, açaí) swap the generic add-on and scale tabs for the model's own sections.
const modelTabs: { key: FormTab; label: string }[] = [{ key: 'data', label: 'Dados' }, { key: 'model', label: 'Modelo' }, { key: 'recipe', label: 'Ficha técnica' }, { key: 'photo', label: 'Foto' }, { key: 'tax', label: 'Fiscal' }, { key: 'pricing', label: 'Custos e margens' }];
const productTypes = [['FINISHED', 'Produto acabado'], ['MERCHANDISE', 'Mercadoria para revenda'], ['RAW_MATERIAL', 'Matéria-prima'], ['PACKAGING', 'Embalagem'], ['IN_PROCESS', 'Produto em processo'], ['BY_PRODUCT', 'Subproduto'], ['CONSUMABLE', 'Uso e consumo'], ['SERVICE', 'Serviço'], ['OTHER', 'Outros']] as const;
type ModifierGroupRow = { id: string; name: string; minSelect: number; maxSelect: number; active: boolean; options: { id: string }[]; products: { productId: string }[] };
const optionalInt = (value: string) => (value.trim() === '' ? null : Number(value));

export default function ProductsPage() {
  const [items, setItems] = useState<Product[]>([]); const [sectors, setSectors] = useState<Sector[]>([]); const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [page, setPage] = useState(1); const [total, setTotal] = useState(0);
  const [prices, setPrices] = useState<Record<string, string>>({}); const [savingPrices, setSavingPrices] = useState(false);
  const [percentage, setPercentage] = useState(''); const [priceDirection, setPriceDirection] = useState<'increase' | 'decrease'>('increase');
  const [templateKey, setTemplateKey] = useState(BASIC_TEMPLATE_KEY);
  const [modelForms, setModelForms] = useState<Record<string, ModelForm>>({}); const [loadingModelId, setLoadingModelId] = useState<string | null>(null);
  const [ingredients, setIngredients] = useState<IngredientOption[]>([]);
  const [defaultMarginPercent, setDefaultMarginPercent] = useState(0);
  const [groups, setGroups] = useState<ModifierGroupRow[]>([]); const [pickedGroups, setPickedGroups] = useState<string[]>([]); const [groupsBusy, setGroupsBusy] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null); const [photoPending, setPhotoPending] = useState<string | null>(null); const [photoBusy, setPhotoBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null); const [requestedTab, setFormTab] = useState<FormTab>('data'); const [taxRules, setTaxRules] = useState<TaxRuleOption[]>([]);
  // The model (pastel, açaí) of the product being created (template chosen) or edited (remembered when the edit starts, so changing the page of the list does not lose it); null for every other product.
  const [editingModel, setEditingModel] = useState<ModelKey | null>(null);
  const selectedTemplate = findTemplate(templateKey);
  const activeModel: ModelKey | null = editingId ? editingModel : selectedTemplate?.model ?? null;
  const modelSlot = activeModel ? (editingId ?? `new:${activeModel}`) : null;
  const modelForm = modelSlot ? modelForms[modelSlot] : undefined;
  const modelReady = !activeModel || modelForm !== undefined;
  const visibleTabs = (activeModel ? modelTabs : formTabs).filter(tab => editingId || tab.key !== 'pricing');
  const formTab: FormTab = visibleTabs.some(tab => tab.key === requestedTab) ? requestedTab : 'data';
  const setModel = (next: ModelForm) => { if (modelSlot) setModelForms(current => ({ ...current, [modelSlot]: next })); };
  async function load(nextPage = page) {
    try {
      const [products, production, categoryList] = await Promise.all([
        api<ListResponse<Product>>(`/products?page=${nextPage}&pageSize=100`), api<ListResponse<Sector>>('/production/sectors'), api<ListResponse<ProductCategory>>('/products/categories'),
      ]);
      setItems(products.items); setTotal(products.total); setPage(nextPage); setPrices({}); setSectors(production.items); setCategories(categoryList.items);
      api<SettingsResponse>('/settings').then(result => {
        const margin = result.settings.products.defaultMarginPercent;
        setDefaultMarginPercent(margin);
        setForm(current => !editingId && current.margin === '' ? { ...current, margin: String(margin) } : current);
      }).catch(e => setMessage(e instanceof Error ? e.message : 'Erro ao carregar a margem padrão'));
      api<ListResponse<TaxRuleOption>>('/tax-rules').then(rules => setTaxRules(rules.items.filter(rule => rule.active !== false))).catch(() => setTaxRules([]));
      return true;
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Erro ao carregar catálogo'); return false; }
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- carregamento único na montagem; load muda a cada render (a paginação é manual)
  }, []);
  function startEdit(item: Product) {
    setForm({
      name: item.name, code: item.code ?? '', price: String(item.price), cost: item.cost == null ? '' : String(item.cost), sectorId: item.sector?.id ?? '', categoryId: item.category?.id ?? '',
      barcode: item.barcode ?? '', favorite: Boolean(item.favorite), soldByWeight: Boolean(item.soldByWeight), active: item.active, sendToScale: Boolean(item.sendToScale),
      scaleCode: item.scaleCode == null ? '' : String(item.scaleCode), scaleDepartment: item.scaleDepartment == null ? '' : String(item.scaleDepartment), shelfLifeDays: item.shelfLifeDays == null ? '' : String(item.shelfLifeDays),
      scaleNotes: item.scaleNotes ?? '', ncm: item.ncm ?? '', cest: item.cest ?? '', taxRuleId: item.taxRuleId ?? '',
      description: item.description ?? '', prepTimeMinutes: item.prepTimeMinutes == null ? '' : String(item.prepTimeMinutes), margin: '',
      gtin: item.gtin ?? '', measureUnit: item.measureUnit ?? 'UN', localOnly: Boolean(item.localOnly), isComponent: Boolean(item.isComponent),
      availableDigitalMenu: item.availableDigitalMenu !== false, availableVirtualStore: item.availableVirtualStore !== false, availableWhatsappAi: item.availableWhatsappAi !== false, availablePosTerminal: item.availablePosTerminal !== false,
      allowNotes: item.allowNotes !== false, allowFreePrice: Boolean(item.allowFreePrice), alwaysShowDescription: Boolean(item.alwaysShowDescription), allowFractionalQuantity: Boolean(item.allowFractionalQuantity), pickupTicket: Boolean(item.pickupTicket), allowIngredientRemoval: Boolean(item.allowIngredientRemoval), allowIngredientSubstitution: Boolean(item.allowIngredientSubstitution), packagingEnabled: Boolean(item.packagingEnabled), packagingPrice: String(item.packagingPrice ?? ''), stockControlled: Boolean(item.stockControlled), stockMin: item.stockMin == null ? '' : String(item.stockMin), initialStock: '', productType: item.productType ?? 'FINISHED',
    });
    setEditingId(item.id); setEditingModel(isModelKey(item.modelKey) ? item.modelKey : null); setFormTab('data'); setMessage(''); setPhoto(null); setPhotoPending(null); void loadGroups(item.id);
    if (isModelKey(item.modelKey)) void openModel(item.id, item.modelKey);
    if (item.image) api<{ dataUrl: string }>(`/products/${item.id}/image`).then(result => setPhoto(result.dataUrl)).catch(() => undefined);
    document.getElementById('product-form')?.scrollIntoView?.({ behavior: 'smooth' });
  }
  function cancelEdit() { setForm({ ...emptyForm, margin: String(defaultMarginPercent) }); setTemplateKey(BASIC_TEMPLATE_KEY); setModelForms({}); setLoadingModelId(null); setPhoto(null); setPhotoPending(null); setEditingId(null); setEditingModel(null); setFormTab('data'); }
  async function loadIngredients() {
    try { setIngredients((await api<ListResponse<IngredientOption>>('/inventory/ingredients')).items.filter(item => item.active !== false)); } catch { setIngredients([]); }
  }
  // The form of a model is created once, when the model is chosen (so its rows keep their keys while the user types) and kept if the user switches models and comes back.
  function chooseTemplate(key: string) {
    const model = findTemplate(key)?.model; setTemplateKey(key); setFormTab('data');
    if (model) { setModelForms(current => (current[`new:${model}`] ? current : { ...current, [`new:${model}`]: emptyModelForm(model) })); void loadIngredients(); }
  }
  // Reopens a saved model fully populated from the database (sizes with their final prices, groups, recipe, margin).
  async function openModel(productId: string, model: ModelKey) {
    setLoadingModelId(productId); void loadIngredients();
    try {
      const state = await api<ModelState>(`/products/${productId}/model`);
      setModelForms(current => ({ ...current, [productId]: modelFormFromState(model, state) }));
    } catch (e) { setMessage(`Não foi possível carregar o modelo do produto: ${e instanceof Error ? e.message : 'erro desconhecido'}`); }
    finally { setLoadingModelId(current => (current === productId ? null : current)); }
  }
  // Deep link from the profitability panel: /products?edit=<id> opens the product on its costs tab.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('edit');
    const target = wanted ? items.find(item => item.id === wanted) : undefined;
    if (target && editingId !== target.id) { startEdit(target); setFormTab('pricing'); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setMessage('');
    const ncm = form.ncm.replace(/\D/g, ''); const cest = form.cest.replace(/\D/g, '');
    if (form.sendToScale && !form.scaleCode.trim()) { setFormTab('scale'); setMessage('Informe o código da balança para enviar o produto à balança.'); return; }
    const gtin = form.gtin.replace(/\D/g, '');
    if (gtin && ![8, 12, 13, 14].includes(gtin.length)) { setFormTab('data'); setMessage('O GTIN deve ter 8, 12, 13 ou 14 dígitos.'); return; }
    if (ncm && ncm.length !== 8) { setFormTab('tax'); setMessage('O NCM deve ter 8 dígitos.'); return; }
    if (cest && cest.length !== 7) { setFormTab('tax'); setMessage('O CEST deve ter 7 dígitos.'); return; }
    const editing = editingId !== null;
    const body = {
      name: form.name, code: form.code || (editing ? null : undefined), price: Number(form.price), cost: editing ? (form.cost === '' ? null : Number(form.cost)) : Number(form.cost || 0),
      sectorId: form.sectorId || (editing ? null : undefined), categoryId: form.categoryId || (editing ? null : undefined), active: form.active,
      barcode: form.barcode.trim() || null, favorite: form.favorite, soldByWeight: form.soldByWeight, sendToScale: form.sendToScale,
      scaleCode: optionalInt(form.scaleCode), scaleDepartment: optionalInt(form.scaleDepartment), shelfLifeDays: optionalInt(form.shelfLifeDays), scaleNotes: form.scaleNotes.trim() || null,
      ncm: ncm || null, cest: cest || null, taxRuleId: form.taxRuleId || null,
      description: form.description.trim() || null, prepTimeMinutes: optionalInt(form.prepTimeMinutes),
      gtin: gtin || null, measureUnit: form.measureUnit, localOnly: form.localOnly, isComponent: form.isComponent,
      availableDigitalMenu: form.availableDigitalMenu, availableVirtualStore: form.availableVirtualStore, availableWhatsappAi: form.availableWhatsappAi, availablePosTerminal: form.availablePosTerminal,
      allowNotes: form.allowNotes, allowFreePrice: form.allowFreePrice, alwaysShowDescription: form.alwaysShowDescription, allowFractionalQuantity: form.allowFractionalQuantity && !form.soldByWeight, pickupTicket: form.pickupTicket, allowIngredientRemoval: form.allowIngredientRemoval, allowIngredientSubstitution: form.allowIngredientSubstitution, packagingEnabled: form.packagingEnabled, packagingPrice: form.packagingEnabled && form.packagingPrice !== '' ? Number(form.packagingPrice) : 0, stockControlled: form.stockControlled, stockMin: form.stockMin === '' ? null : Number(form.stockMin), ...(!editing ? { initialStock: form.stockControlled && form.initialStock !== '' ? Number(form.initialStock) : 0 } : {}), productType: form.productType,
    };
    const template = editing ? null : findTemplate(templateKey); const pendingPhoto = editing ? null : photoPending;
    const model = activeModel; const draft = model ? modelForm : undefined;
    if (model) {
      if (!draft) { setMessage('Aguarde o carregamento do modelo antes de salvar.'); return; }
      const issue = validateModelForm(model, draft); if (issue) { setFormTab(issue.tab); setMessage(issue.message); return; }
    }
    try {
      // A model saves the product, its groups and options, recipe and margin in one operation; the base price comes from its sizes.
      const saved = model && draft
        ? (await api<{ product: { id: string } }>(editing ? `/products/${editingId}/model` : `/products/models/${model}`, { method: editing ? 'PUT' : 'POST', body: JSON.stringify(buildModelPayload(model, draft, { ...body, soldByWeight: false, allowFractionalQuantity: false, allowFreePrice: false })) })).product
        : await api<{ id: string }>(editing ? `/products/${editingId}` : '/products', { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      cancelEdit(); await load();
      let photoFailed = false;
      if (pendingPhoto) { try { await api(`/products/${saved.id}/image`, { method: 'PUT', body: JSON.stringify({ dataUrl: pendingPhoto }) }); await load(); } catch { photoFailed = true; } }
      if (template && template.groups.length > 0) {
        try { await attachTemplateGroups(saved.id, template.groups); setMessage(`Produto cadastrado com os grupos do ${template.label.toLowerCase()}. Ajuste preços e opções em Adicionais e combos.`); }
        catch (e) { setMessage(`Produto cadastrado, mas os grupos do modelo não foram vinculados: ${e instanceof Error ? e.message : 'erro desconhecido'}`); }
      } else setMessage(photoFailed ? 'Produto cadastrado, mas a foto não foi salva. Edite o produto e envie novamente.' : editing ? 'Produto atualizado.' : model && template ? `Produto cadastrado com o ${template.label.toLowerCase()}. Confira a ficha técnica e o cardápio.` : 'Produto cadastrado.');
    } catch (e) { setMessage(e instanceof Error ? e.message : editing ? 'Erro ao atualizar produto' : 'Erro ao cadastrar produto'); }
  }
  async function loadGroups(productId: string) {
    try { const list = (await api<ListResponse<ModifierGroupRow>>('/catalog/modifier-groups')).items; setGroups(list); setPickedGroups(list.filter(group => group.products.some(link => link.productId === productId)).map(group => group.id)); }
    catch { setGroups([]); }
  }
  async function saveGroups() {
    if (!editingId) return;
    setGroupsBusy(true); setMessage('');
    try { await api(`/catalog/products/${editingId}/modifier-groups`, { method: 'PUT', body: JSON.stringify({ groupIds: pickedGroups }) }); setMessage('Grupos de adicionais atualizados.'); await loadGroups(editingId); }
    catch (e) { setMessage(e instanceof Error ? e.message : 'Erro ao vincular os grupos'); } finally { setGroupsBusy(false); }
  }
  async function choosePhoto(file: File | undefined) {
    if (!file) return;
    setMessage(''); setPhotoBusy(true);
    try {
      const dataUrl = await fileToDataUrl(file);
      if (editingId) { await api(`/products/${editingId}/image`, { method: 'PUT', body: JSON.stringify({ dataUrl }) }); setMessage('Foto atualizada.'); await load(); } else setPhotoPending(dataUrl);
      setPhoto(dataUrl);
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Erro ao enviar a foto'); } finally { setPhotoBusy(false); }
  }
  async function removePhoto() {
    setMessage(''); setPhotoBusy(true);
    try { if (editingId) { await api(`/products/${editingId}/image`, { method: 'DELETE' }); setMessage('Foto removida.'); await load(); } setPhoto(null); setPhotoPending(null); }
    catch (e) { setMessage(e instanceof Error ? e.message : 'Erro ao remover a foto'); } finally { setPhotoBusy(false); }
  }
  async function changeCategory(item: Product, categoryId: string) {
    setMessage('');
    try { await api(`/products/${item.id}`, { method: 'PATCH', body: JSON.stringify({ categoryId: categoryId || null }) }); if (await load()) setMessage('Categoria atualizada.'); }
    catch (e) { setMessage(e instanceof Error ? e.message : 'Erro ao atualizar categoria'); }
  }
  function selectPrice(item: Product, checked: boolean) {
    setPrices(current => {
      const next = { ...current };
      if (checked) next[item.id] = String(item.price);
      else delete next[item.id];
      return next;
    });
  }
  function previewPercentage() {
    const text = percentage.trim().replace(',', '.');
    if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(text) || Number(text) > 100) {
      setMessage('Informe um percentual entre 0 e 100, com até duas casas decimais.'); return;
    }
    const [whole, fraction = ''] = text.split('.');
    const basisPoints = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    const next: Record<string, string> = {};
    for (const item of items.filter(product => Object.hasOwn(prices, product.id))) {
      const [units, cents = ''] = String(item.price).split('.');
      const original = Number(units) * 100 + Number(cents.padEnd(2, '0'));
      const factor = 10000 + (priceDirection === 'increase' ? basisPoints : -basisPoints);
      const result = Math.floor(original / 10000) * factor + Math.round((original % 10000) * factor / 10000);
      if (result > 999999999999) { setMessage('O ajuste ultrapassa o preço máximo permitido.'); return; }
      next[item.id] = `${Math.floor(result / 100)}.${String(result % 100).padStart(2, '0')}`;
    }
    setPrices(next); setMessage('');
  }
  async function savePrices() {
    const selected = items.filter(item => Object.hasOwn(prices, item.id));
    const changes = selected.map(item => ({ id: item.id, expectedPrice: String(item.price), price: prices[item.id].trim().replace(',', '.') }));
    if (!changes.length || changes.some(item => !/^\d{1,10}(?:\.\d{1,2})?$/.test(item.price))) {
      setMessage('Informe preços válidos, não negativos, com até duas casas decimais.'); return;
    }
    if (!window.confirm(`Confirmar a alteração de preços de ${changes.length} produto(s)?`)) return;
    setSavingPrices(true); setMessage('');
    try {
      await api('/products/prices/bulk', { method: 'PATCH', body: JSON.stringify({ items: changes }) });
      if (await load()) setMessage('Preços atualizados.');
      else setMessage('Preços atualizados, mas não foi possível atualizar o catálogo. Tente atualizar a lista.');
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Erro ao atualizar preços'); }
    finally { setSavingPrices(false); }
  }
  const costValue = Number(form.cost); const marginValue = Number(form.margin);
  // Price that leaves the wanted profit on top of the cost (markup over cost).
  const suggestedPrice = form.cost !== '' && form.margin !== '' && costValue > 0 && marginValue >= 0 ? Math.round(costValue * (1 + marginValue / 100) * 100) / 100 : null;
  const activeItems = items.filter(item => item.active);
  const quality = (() => {
    if (activeItems.length === 0) return null;
    const missing = { photo: activeItems.filter(item => !item.image).length, description: activeItems.filter(item => !item.description?.trim()).length, category: activeItems.filter(item => !item.category).length };
    const score = Math.round((1 - (missing.photo + missing.description + missing.category) / (activeItems.length * 3)) * 100);
    return { score, missing };
  })();
  const term = search.trim().toLocaleLowerCase('pt-BR');
  const visibleItems = items.filter(item => `${item.name} ${item.code ?? ''} ${item.barcode ?? ''} ${item.sector?.name ?? ''}`.toLocaleLowerCase('pt-BR').includes(term));
  const selectedItems = items.filter(item => Object.hasOwn(prices, item.id));
  return <AppShell title="Produtos e produção">
    {message && <Notice message={message} kind={message.startsWith('Produto cadastrado com') || message.startsWith('Foto ') || message.startsWith('Grupos de adicionais atualizados') || message.startsWith('Saldo do produto atualizado') || message.includes('cadastrado') || message === 'Produto atualizado.' || message === 'Preços atualizados.' || message === 'Categoria atualizada.' ? 'success' : 'error'} />}
    <section id="product-form" className={`${panelClass} mb-6`}>
      <h2 className="mb-4 text-lg font-semibold">{editingId ? 'Editar produto' : 'Novo produto'}</h2>
      {!editingId && <div className="mb-4">
        <TemplatePicker label="Começar de um modelo" value={templateKey} onChange={chooseTemplate} />
        {selectedTemplate && !selectedTemplate.model && <p className="mt-2 text-xs text-slate-600">{selectedTemplate.hint}{selectedTemplate.groups.length > 0 && <> Ao salvar, vincula os grupos: <strong>{selectedTemplate.groups.map(group => group.name).join(', ')}</strong> (grupos que já existem são reaproveitados).</>}</p>}
      </div>}
      {activeModel && <ModelBanner template={findTemplate(activeModel)!} editing={Boolean(editingId)} />}
      <Tabs tabs={visibleTabs} value={formTab} onChange={setFormTab} label="Seções do produto" />
      <form onSubmit={submit} className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {formTab === 'data' && <>
          <Field label="Nome" required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
          <Field label="Código" value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} />
          <Field label="GTIN (EAN)" inputMode="numeric" maxLength={14} placeholder="8, 12, 13 ou 14 dígitos" value={form.gtin} onChange={e => setForm({ ...form, gtin: e.target.value })} />
          <Select label="Tipo do produto" value={form.productType} onChange={e => setForm({ ...form, productType: e.target.value })}>{productTypes.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select>
          <Select label="Unidade de medida" value={form.measureUnit} onChange={e => setForm({ ...form, measureUnit: e.target.value })}>{measureUnits.map(([key, label]) => <option key={key} value={key}>{label} ({key})</option>)}</Select>
          <Field label="Código de barras" inputMode="numeric" maxLength={40} value={form.barcode} onChange={e => setForm({ ...form, barcode: e.target.value })} />
          {activeModel ? <div>
            <Field label="Preço base — a partir do menor tamanho (R$)" readOnly value={modelForm && modelBasePrice(modelForm) !== null ? modelBasePrice(modelForm)!.toFixed(2) : ''} placeholder="Definido pelos tamanhos" />
            <p className="mt-1 text-xs text-slate-600">O preço de venda vem dos tamanhos, na aba Modelo. Custo e margem ficam na aba Ficha técnica.</p>
          </div> : <>
          <Field label={form.soldByWeight ? 'Preço por kg (R$)' : 'Preço de venda (R$)'} type="number" min="0" step="0.01" required value={form.price} onChange={e => setForm({ ...form, price: e.target.value })} />
          <Field label="Custo (R$)" type="number" min="0" step="0.01" value={form.cost} onChange={e => setForm({ ...form, cost: e.target.value })} /></>}
          {!activeModel && <div>
            <Field label="Margem que quero ganhar (%)" type="number" min="0" max="1000" step="0.1" value={form.margin} onChange={e => setForm({ ...form, margin: e.target.value })} />
            {suggestedPrice !== null && <p className="mt-1 text-xs text-slate-600">Preço sugerido: <strong>{formatMoney(suggestedPrice)}</strong> <button type="button" className="font-semibold text-brand-700 underline" onClick={() => setForm({ ...form, price: suggestedPrice.toFixed(2) })}>usar</button></p>}
          </div>}
          <Field label="Tempo de preparo (min)" type="number" min="0" max="1440" value={form.prepTimeMinutes} onChange={e => setForm({ ...form, prepTimeMinutes: e.target.value })} />
          <label className="block text-sm font-medium text-slate-700 md:col-span-2 xl:col-span-3">Descrição<textarea className={textareaClass} rows={2} maxLength={2000} placeholder="Aparece no cardápio e na loja virtual" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></label>
          <Select label="Setor de produção" value={form.sectorId} onChange={e => setForm({ ...form, sectorId: e.target.value })}><option value="">Sem setor</option>{sectors.map(sector => <option key={sector.id} value={sector.id}>{sector.name}</option>)}</Select>
          <Select label="Categoria" value={form.categoryId} onChange={e => setForm({ ...form, categoryId: e.target.value })}><option value="">Sem categoria</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</Select>
          <div className="flex flex-col justify-end gap-2">
            <Check label="Favorito" checked={form.favorite} onChange={e => setForm({ ...form, favorite: e.target.checked })} />
            <Check label="Permitir observações do cliente no item" checked={form.allowNotes} onChange={e => setForm({ ...form, allowNotes: e.target.checked })} />
            <Check label="Permitir retirar ingredientes da receita (Vendedor IA)" checked={form.allowIngredientRemoval} onChange={e => setForm({ ...form, allowIngredientRemoval: e.target.checked })} />
            <Check label="Permitir substituir ingredientes da receita (Vendedor IA)" checked={form.allowIngredientSubstitution} onChange={e => setForm({ ...form, allowIngredientSubstitution: e.target.checked })} />
            <Check label="Sempre mostrar descrição no PDV" checked={form.alwaysShowDescription} onChange={e => setForm({ ...form, alwaysShowDescription: e.target.checked })} />
            <Check label="Somente atendimento local (fora da loja virtual e do robô)" checked={form.localOnly} onChange={e => setForm(current => e.target.checked ? { ...current, localOnly: true, availableVirtualStore: false, availableWhatsappAi: false } : { ...current, localOnly: false })} />
            <Check label="Componente (não é vendido sozinho online)" checked={form.isComponent} onChange={e => setForm(current => e.target.checked ? { ...current, isComponent: true, availableDigitalMenu: false, availableVirtualStore: false, availableWhatsappAi: false } : { ...current, isComponent: false })} />
            {!activeModel && <Check label="Vendido por peso (preço por kg)" checked={form.soldByWeight} onChange={e => setForm({ ...form, soldByWeight: e.target.checked })} />}
            {!activeModel && !form.soldByWeight && <Check label="Fracionado (permite quantidades decimais)" checked={form.allowFractionalQuantity} onChange={e => setForm({ ...form, allowFractionalQuantity: e.target.checked })} />}
            <Check label="Ticket de retirada para este produto" checked={form.pickupTicket} onChange={e => setForm({ ...form, pickupTicket: e.target.checked })} />
            <Check label="Habilitar embalagem" checked={form.packagingEnabled} onChange={e => setForm({ ...form, packagingEnabled: e.target.checked })} />
            {!activeModel && <Check label="Preço livre (UN) — permite informar o preço no PDV" checked={form.allowFreePrice} onChange={e => setForm({ ...form, allowFreePrice: e.target.checked })} />}
            <Check label="Controlar saldo" checked={form.stockControlled} onChange={e => setForm({ ...form, stockControlled: e.target.checked })} />
            {editingId && <Check label="Produto ativo" checked={form.active} onChange={e => setForm({ ...form, active: e.target.checked })} />}
          </div>
          <div className="rounded-xl border border-brand-200 bg-brand-50/40 p-4 md:col-span-2 xl:col-span-3" aria-label="Disponibilidade e distribuição">
            <p className="text-xs font-bold uppercase tracking-wider text-brand-700">Disponibilidade e distribuição</p>
            <p className="mt-0.5 text-xs text-slate-600">Escolha de forma independente em quais canais este produto será publicado e vendido. Todos os canais compartilham o mesmo cadastro e o mesmo estoque central.</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              <Check label="Disponível no Cardápio Digital" checked={form.availableDigitalMenu} onChange={e => setForm(current => e.target.checked ? { ...current, availableDigitalMenu: true, isComponent: false } : { ...current, availableDigitalMenu: false })} />
              <Check label="Disponível na Loja Virtual" checked={form.availableVirtualStore} onChange={e => setForm(current => e.target.checked ? { ...current, availableVirtualStore: true, localOnly: false, isComponent: false } : { ...current, availableVirtualStore: false })} />
              <Check label="Disponível para o RM Vendedor IA (WhatsApp)" checked={form.availableWhatsappAi} onChange={e => setForm(current => e.target.checked ? { ...current, availableWhatsappAi: true, localOnly: false, isComponent: false } : { ...current, availableWhatsappAi: false })} />
              <Check label="Disponível no POS Maquininha (PDV)" checked={form.availablePosTerminal} onChange={e => setForm({ ...form, availablePosTerminal: e.target.checked })} />
            </div>
          </div>
          {form.packagingEnabled && <div className="md:col-span-2 xl:col-span-3"><Field label="Preço da embalagem (R$)" type="number" min="0" max="9999999999.99" step="0.01" value={form.packagingPrice} onChange={e => setForm({ ...form, packagingPrice: e.target.value })} /><p className="mt-1 text-xs text-slate-500">A cobrança só é aplicada quando a embalagem for marcada no item do pedido.</p></div>}
          {form.stockControlled && <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 md:col-span-2 xl:col-span-3 sm:grid-cols-2">
            {!editingId && <Field label="Estoque inicial" type="number" min="0" max="999999999.999" step="0.001" value={form.initialStock} onChange={e => setForm({ ...form, initialStock: e.target.value })} />}
            <Field label="Estoque mínimo (opcional)" type="number" min="0" max="999999999.999" step="0.001" value={form.stockMin} onChange={e => setForm({ ...form, stockMin: e.target.value })} />
            <p className="text-xs text-slate-600 sm:col-span-2">O saldo é reservado quando o pedido é criado, devolvido se ele for cancelado e atualizado por movimentações registradas.</p>
          </div>}
        </>}
        {formTab === 'model' && activeModel && (modelForm ? <ModelSections modelKey={activeModel} form={modelForm} onChange={setModel} sectors={sectors} ingredients={ingredients} /> : <p className="text-sm text-slate-600 md:col-span-2 xl:col-span-3">{loadingModelId === editingId ? 'Carregando o modelo do produto…' : 'Não foi possível carregar o modelo deste produto. Feche a edição e tente novamente.'}</p>)}
        {formTab === 'recipe' && activeModel && (modelForm ? <ModelRecipe form={modelForm} onChange={setModel} ingredients={ingredients} cost={form.cost} onCostChange={cost => setForm(current => ({ ...current, cost }))} defaultMarginPercent={defaultMarginPercent} /> : <p className="text-sm text-slate-600 md:col-span-2 xl:col-span-3">{loadingModelId === editingId ? 'Carregando o modelo do produto…' : 'Não foi possível carregar o modelo deste produto. Feche a edição e tente novamente.'}</p>)}
        {formTab === 'groups' && <div className="md:col-span-2 xl:col-span-3">
          {!editingId ? <p className="text-sm text-slate-600">Salve o produto primeiro e depois edite-o para vincular grupos de adicionais (ou comece de um modelo acima, que já vincula os grupos).</p> : groups.length === 0 ? <p className="text-sm text-slate-600">Nenhum grupo de adicionais cadastrado. Crie em <Link href="/catalog" className="font-semibold text-brand-700 underline">Adicionais e combos</Link>.</p> : <>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{groups.map(group => <Check key={group.id} label={`${group.name} (${group.minSelect > 0 ? `mín. ${group.minSelect}, ` : ''}até ${group.maxSelect} · ${group.options.length} opção(ões))${group.active ? '' : ' — inativo'}`} checked={pickedGroups.includes(group.id)} onChange={e => setPickedGroups(current => e.target.checked ? [...current, group.id] : current.filter(id => id !== group.id))} />)}</div>
            <div className="mt-3 flex items-center gap-3"><button type="button" className={buttonClass} disabled={groupsBusy} onClick={() => void saveGroups()}>{groupsBusy ? 'Salvando...' : 'Salvar vínculos'}</button><Link href="/catalog" className="text-xs font-semibold text-brand-700 underline">Gerenciar grupos e combos</Link></div>
          </>}
        </div>}
        {formTab === 'photo' && <div className="md:col-span-2 xl:col-span-3">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex h-32 w-32 items-center justify-center overflow-hidden rounded-2xl border border-dashed border-slate-300 bg-slate-50 text-sm text-slate-400">
              {/* eslint-disable-next-line @next/next/no-img-element -- local preview of a data URL */}
              {photo ? <img src={photo} alt="Foto do produto" className="h-full w-full object-cover" /> : 'Sem foto'}
            </div>
            <div className="grid gap-2">
              <label className={`${secondaryButtonClass} inline-block cursor-pointer text-center`}>{photoBusy ? 'Enviando...' : photo ? 'Trocar foto' : 'Escolher foto'}<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={photoBusy} onChange={event => { void choosePhoto(event.target.files?.[0]); event.target.value = ''; }} /></label>
              {photo && <button type="button" className={secondaryButtonClass} disabled={photoBusy} onClick={() => void removePhoto()}>Remover foto</button>}
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-500">PNG, JPEG ou WebP. A imagem é reduzida automaticamente (até 800 px) e aparece na loja virtual. {editingId ? 'A foto é salva assim que você a escolhe.' : 'Ela será enviada junto com o cadastro do produto.'}</p>
        </div>}
        {formTab === 'scale' && <>
          <div className="md:col-span-2 xl:col-span-3"><Toggle label="Enviar para balança" hint="Inclui o produto no arquivo de itens gerado em Arquivo para balança. Exige o código da balança." checked={form.sendToScale} onChange={sendToScale => setForm({ ...form, sendToScale })} /></div>
          <Field label="Código da balança (PLU)" type="number" min="1" max="9999999" value={form.scaleCode} onChange={e => setForm({ ...form, scaleCode: e.target.value })} />
          <Field label="Departamento" type="number" min="0" max="99" value={form.scaleDepartment} onChange={e => setForm({ ...form, scaleDepartment: e.target.value })} />
          <Field label="Validade (dias)" type="number" min="0" max="999" value={form.shelfLifeDays} onChange={e => setForm({ ...form, shelfLifeDays: e.target.value })} />
          <label className="block text-sm font-medium text-slate-700 md:col-span-2 xl:col-span-3">Observações da balança<textarea className={textareaClass} rows={2} maxLength={500} value={form.scaleNotes} onChange={e => setForm({ ...form, scaleNotes: e.target.value })} /></label>
          <p className="text-xs text-slate-500 md:col-span-2 xl:col-span-3">Produtos de balança normalmente são vendidos por peso. O código da balança é único em todo o restaurante. <Link href="/scale-file" className="font-semibold text-brand-700 underline">Gerar arquivo para a balança</Link></p>
        </>}
        {formTab === 'pricing' && editingId && <ProductPricingTab productId={editingId} onSynced={product => { setForm(current => ({ ...current, price: String(product.price), cost: product.cost === null ? '' : String(product.cost) })); setModelForms(current => (current[editingId] ? { ...current, [editingId]: followBasePrice(current[editingId], Number(product.price)) } : current)); void load(); }} />}
        {formTab === 'tax' && <>
          <Field label="NCM" inputMode="numeric" placeholder="8 dígitos" maxLength={10} value={form.ncm} onChange={e => setForm({ ...form, ncm: e.target.value })} />
          <Field label="CEST" inputMode="numeric" placeholder="7 dígitos" maxLength={9} value={form.cest} onChange={e => setForm({ ...form, cest: e.target.value })} />
          <Select label="Regra tributária" value={form.taxRuleId} onChange={e => setForm({ ...form, taxRuleId: e.target.value })}><option value="">Sem regra tributária</option>{taxRules.map(rule => <option key={rule.id} value={rule.id}>{rule.name}</option>)}</Select>
          {taxRules.length === 0 && <p className="text-xs text-slate-500 md:col-span-2 xl:col-span-3">Nenhuma regra tributária disponível. Os dados fiscais ficam apenas cadastrados; a emissão depende do provedor fiscal configurado.</p>}
        </>}
        <div className="flex items-end gap-2 md:col-span-2 xl:col-span-3"><button className={buttonClass} disabled={!modelReady}>{editingId ? 'Salvar alterações' : 'Adicionar produto'}</button>{editingId && <button type="button" className={secondaryButtonClass} onClick={cancelEdit}>Cancelar edição</button>}<Link href="/categories" className={secondaryButtonClass}>Categorias</Link></div>
      </form>
    </section>
    {editingId && form.stockControlled && (() => {
      const currentProduct = items.find(item => item.id === editingId);
      return <ProductStockPanel
        productId={editingId}
        productName={form.name || currentProduct?.name || 'Produto'}
        measureUnit={form.measureUnit || currentProduct?.measureUnit || 'UN'}
        stockQuantity={Number(currentProduct?.stockQuantity ?? 0)}
        stockMin={form.stockMin === '' ? null : Number(form.stockMin)}
        channels={{ digitalMenu: form.availableDigitalMenu, virtualStore: form.availableVirtualStore, whatsappAi: form.availableWhatsappAi, posTerminal: form.availablePosTerminal }}
        onUpdated={async msg => { if (await load()) setMessage(msg); }}
        onError={setMessage}
      />;
    })()}
    {quality && <section className={`${panelClass} mb-6`} aria-label="Qualidade do cardápio">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="text-xs font-semibold uppercase tracking-wider text-brand-700">Qualidade do cardápio</p><p className="mt-1 text-sm text-slate-600">Produtos ativos com foto, descrição e categoria vendem mais na loja virtual.</p></div>
        <Badge tone={quality.score >= 80 ? 'green' : quality.score >= 50 ? 'amber' : 'red'}>{quality.score}%</Badge>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-500" style={{ width: `${quality.score}%` }} /></div>
      <p className="mt-3 text-xs text-slate-600">Faltam: {quality.missing.photo} sem foto · {quality.missing.description} sem descrição · {quality.missing.category} sem categoria (de {activeItems.length} ativos nesta página).</p>
    </section>}
    <section className={panelClass}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-brand-700">Seu cardápio</p><h2 className="mt-1 text-lg font-semibold">Catálogo ({visibleItems.length} nesta página; {total} no total)</h2></div><div className="w-full sm:max-w-xs"><Field label="Pesquisar nesta página" type="search" placeholder="Nome, código ou setor" value={search} onChange={event => setSearch(event.target.value)} /></div></div>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-slate-600"><tr><th className="p-3">Ajustar</th><th className="p-3">Produto</th><th className="p-3">Canais</th><th className="p-3">Código</th><th className="p-3">Categoria</th><th className="p-3">Setor</th><th className="p-3">Preço</th><th className="p-3">Situação</th><th className="p-3">Estoque</th><th className="p-3">Ações</th></tr></thead>
        <tbody>{visibleItems.map(item => <tr key={item.id} className="border-b border-slate-200">
          <td className="p-3"><input type="checkbox" aria-label={`Selecionar ${item.name} para ajuste de preço`} checked={Object.hasOwn(prices, item.id)} disabled={savingPrices} onChange={event => selectPrice(item, event.target.checked)} /></td>
          <td className="p-3 font-semibold">{item.favorite && <span aria-label="Favorito" title="Favorito" className="mr-1 text-brand-600">★</span>}{item.name}{item.localOnly && <> <Badge tone="amber">Só local</Badge></>}{item.isComponent && <> <Badge tone="neutral">Componente</Badge></>}{item.soldByWeight && <> <Badge tone="blue">Por kg</Badge></>}{item.allowFractionalQuantity && <> <Badge tone="blue">Fracionado</Badge></>}{item.sendToScale && <> <Badge tone="gold">Balança {item.scaleCode}</Badge></>}{isModelKey(item.modelKey) && <> <Badge tone="gold">{modelBadge(item.modelKey)}</Badge></>}</td>
          <td className="p-3"><div className="flex flex-wrap gap-1">{item.availableDigitalMenu !== false && <Badge tone="green">Cardápio</Badge>}{item.availableVirtualStore !== false && <Badge tone="blue">Loja</Badge>}{item.availableWhatsappAi !== false && <Badge tone="gold">Vendedor IA</Badge>}{item.availablePosTerminal !== false && <Badge tone="neutral">POS</Badge>}</div></td>
          <td className="p-3">{item.code || '—'}</td>
          <td className="p-3"><select aria-label={`Categoria de ${item.name}`} className="rounded-lg border border-slate-300 bg-white px-2 py-1.5" value={item.category?.id ?? ''} disabled={savingPrices || selectedItems.length > 0} onChange={event => void changeCategory(item, event.target.value)}><option value="">Sem categoria</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></td>
          <td className="p-3">{item.sector?.name || '—'}</td><td className="whitespace-nowrap p-3 font-semibold">{isModelKey(item.modelKey) && <span className="block text-xs font-normal text-slate-500">a partir de</span>}{formatMoney(item.price)}{item.soldByWeight ? '/kg' : ''}</td><td className="p-3"><span className={`rounded-full px-2.5 py-1 text-xs font-medium ${item.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>{item.active ? 'Ativo' : 'Inativo'}</span></td><td className="p-3"><div className="flex flex-col items-start gap-1">{item.stockControlled ? <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${item.stockMin != null && Number(item.stockQuantity ?? 0) <= Number(item.stockMin) ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>Saldo {Number(item.stockQuantity ?? 0).toFixed(3)}</span> : <span className="text-slate-400">Não controlado</span>}{item.active && <Link href={`/inventory?productId=${encodeURIComponent(item.id)}#ficha-tecnica`} className={`${secondaryButtonClass} inline-block whitespace-nowrap`}>Ficha técnica</Link>}</div></td><td className="p-3"><button type="button" className={secondaryButtonClass} disabled={savingPrices} onClick={() => startEdit(item)}>Editar</button></td>
        </tr>)}</tbody>
      </table></div>
      {visibleItems.length === 0 && <p className="p-4 text-sm text-slate-500">{items.length ? 'Nenhum produto encontrado.' : 'Nenhum produto cadastrado.'}</p>}
      <div className="mt-4 flex items-center gap-3"><button type="button" className={secondaryButtonClass} disabled={page === 1 || savingPrices} onClick={() => void load(page - 1)}>Anterior</button><span className="text-sm">Página {page}</span><button type="button" className={secondaryButtonClass} disabled={page * 100 >= total || savingPrices} onClick={() => void load(page + 1)}>Próxima</button><button type="button" className={secondaryButtonClass} disabled={savingPrices} onClick={() => void load()}>Atualizar lista</button></div>
    </section>
    {selectedItems.length > 0 && <section className={`${panelClass} mt-6`}>
      <h2 className="text-lg font-semibold">Revisar preços ({selectedItems.length})</h2>
      <p className="mt-1 text-sm text-slate-500">Confira os valores antes de confirmar. Alterar a página ou atualizar a lista descarta a seleção.</p>
      <div className="mt-4 flex flex-wrap items-end gap-3"><label className="text-sm text-slate-700">Ajuste percentual<select className="mt-1 block rounded-xl border border-slate-300 bg-white px-3 py-2.5" value={priceDirection} disabled={savingPrices} onChange={event => setPriceDirection(event.target.value === 'decrease' ? 'decrease' : 'increase')}><option value="increase">Aumentar</option><option value="decrease">Reduzir</option></select></label><div className="w-40"><Field label="Percentual (%)" inputMode="decimal" value={percentage} disabled={savingPrices} onChange={event => setPercentage(event.target.value)} /></div><button type="button" className={secondaryButtonClass} disabled={savingPrices} onClick={previewPercentage}>Calcular prévia</button></div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">{selectedItems.map(item => <div key={item.id} className="rounded-lg border border-slate-200 p-3"><p className="font-semibold">{item.name}</p><p className="mb-2 text-sm">Preço atual: {formatMoney(item.price)}</p><Field label={`Novo preço de ${item.name} (R$)`} inputMode="decimal" value={prices[item.id]} disabled={savingPrices} onChange={event => setPrices(current => ({ ...current, [item.id]: event.target.value }))} /></div>)}</div>
      <button type="button" className={`${buttonClass} mt-4`} disabled={savingPrices} onClick={() => void savePrices()}>{savingPrices ? 'Salvando...' : 'Confirmar preços'}</button>
    </section>}
  </AppShell>;
}
