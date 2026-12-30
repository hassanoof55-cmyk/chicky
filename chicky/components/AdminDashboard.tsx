import { createAdminConfigSaver, ConfigSaveStatus, upsertConfigEntry, parseDeliveryFee } from '../lib/adminConfig';
import { disposeLeafletMap } from '../lib/leafletCleanup';
import { fetchOrdersPage, fetchOrderStats, exportOrdersCsv, orderDateRange, ORDER_PAGE_SIZE, EMPTY_ORDER_STATS, EMPTY_ORDER_FILTERS, type OrderFilters, type AdminOrderStats } from '../lib/adminOrders';
import AdminOrderCard from './AdminOrderCard';
import './adminOrders.css';

import React, { useState, useRef, useEffect } from 'react';
import {
  X, Plus, Edit2, Trash2, Search, Layout, Database,
  Settings2, Truck, Map as MapIcon, AppWindow,
  Sparkles, Star, Flame, Image as ImageIcon, Save,
  ChevronRight, ChevronUp, ChevronDown, Phone, Globe, Facebook, Instagram, Upload, FileImage,
  RotateCcw, Layers, Hash, Check, Trash, Info, Key, MapPin,
  Palette, Share2, BarChart3, ListOrdered, AlignLeft, Eye, Tag as TagIcon,
  ArrowRight, MousePointer2, Navigation, CheckCircle2, Bell, Loader2, Download, FileSpreadsheet
} from 'lucide-react';
import { Product, SiteConfig, Area, HeroBanner, TagConfig, CategoryConfig, OrderDetails, StoredOrder, ProductSize } from '../types';
import { supabase } from '../lib/supabase';
import { optimizeImage, IMAGE_CACHE_SECONDS, type ImagePurpose } from '../lib/imageUpload';

declare var L: any;

const TikTokIcon = ({ size = 18, className = "" }: { size?: number; className?: string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} xmlns="http://www.w3.org/2000/svg">
    <path d="M19.589 6.686a4.793 4.793 0 0 1-3.77-4.245V2h-3.445v13.672a2.896 2.896 0 0 1-5.201 1.743l-.002-.001.002.001a2.895 2.895 0 0 1 3.183-4.51v-3.5a6.329 6.329 0 0 0-5.232 10.192 6.337 6.337 0 0 0 11.32-4.045V8.698a7.92 7.92 0 0 0 5.435 2.551v-3.47a4.797 4.797 0 0 1-2.29-.093z" />
  </svg>
);

interface AdminDashboardProps {
  isOpen: boolean;
  onClose: () => void;
  onSignOut: () => void;
  menu: Product[];
  onUpdateMenu: (newMenu: Product[]) => void;
  config: SiteConfig;
  onUpdateConfig: (newConfig: SiteConfig) => void;
}

const AdminDashboard: React.FC<AdminDashboardProps> = ({ isOpen, onClose, onSignOut, menu, onUpdateMenu, config: persistedConfig, onUpdateConfig }) => {
  const [config, setDraftConfig] = useState(persistedConfig);
  const [configSaveStatus, setConfigSaveStatus] = useState<ConfigSaveStatus | 'dirty' | null>(null);
  const configSaveStatusRef = useRef<ConfigSaveStatus | 'dirty' | null>(null);
  const [actionError, setActionError] = useState('');
  const [configBusy, setConfigBusy] = useState(false);
  const [feeEdit, setFeeEdit] = useState<{ id: string; value: string } | null>(null);
  const editedFee = parseDeliveryFee(feeEdit?.value ?? '');
  const configSaver = useRef<ReturnType<typeof createAdminConfigSaver> | null>(null);
  if (!configSaver.current) configSaver.current = createAdminConfigSaver(supabase, {
    onDraft: setDraftConfig, onSaved: onUpdateConfig, onBusy: setConfigBusy,
    onStatus: status => { configSaveStatusRef.current = status; setConfigSaveStatus(status); }
  });
  useEffect(() => {
    if (!['saving', 'dirty', 'error'].includes(configSaveStatusRef.current || '')) setDraftConfig(persistedConfig);
  }, [persistedConfig]);
  const editConfig = (next: SiteConfig) => {
    configSaver.current!.stage(next);
  };
  const [activeTab, setActiveTab] = useState<'menu' | 'builder' | 'areas' | 'orders' | 'marketing'>('orders');
  const [ordersView, setOrdersView] = useState<'tracking' | 'reports'>('tracking');
  const [filterDraft, setFilterDraft] = useState<OrderFilters>(EMPTY_ORDER_FILTERS);
  const [orderFilters, setOrderFilters] = useState<OrderFilters>(EMPTY_ORDER_FILTERS);
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const ordersScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (activeTab === 'orders' && ordersScrollRef.current) ordersScrollRef.current.scrollTop = 0; }, [activeTab, ordersView]);
  const [builderSubTab, setBuilderSubTab] = useState<'branding' | 'hero' | 'categories' | 'tags' | 'social'>('branding');
  const [orders, setOrders] = useState<StoredOrder[]>([]);
  const [promoCodes, setPromoCodes] = useState<any[]>([]);
  const [newPromo, setNewPromo] = useState<any>({ code: '', discount_type: 'percentage', discount_value: 0, min_order_value: 0, applicable_categories: [], applicable_products: [] });
  const [filterType, setFilterType] = useState<'day' | 'month' | 'year'>('month');
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
  const [selectedMonth, setSelectedMonth] = useState(new Date().toISOString().slice(0, 7));
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear().toString());
  const [ordersPage, setOrdersPage] = useState(0);
  const [ordersRefresh, setOrdersRefresh] = useState(0);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState('');
  const [pageResult, setPageResult] = useState<{ key: string; total: number } | null>(null);
  const [statsResult, setStatsResult] = useState<{ key: string; stats: AdminOrderStats } | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState('');
  const [exporting, setExporting] = useState(false);
  const exportController = useRef<AbortController | null>(null);
  const periodValue = filterType === 'day' ? selectedDate : filterType === 'month' ? selectedMonth : selectedYear;
  const pageKey = `${ordersPage}:${ordersRefresh}:${JSON.stringify(orderFilters)}`;
  const statsKey = `${filterType}:${periodValue}:${ordersRefresh}`;
  const ordersReady = pageResult?.key === pageKey && !ordersLoading && !ordersError;
  const statsReady = statsResult?.key === statsKey && !statsLoading && !statsError;
  const stats: AdminOrderStats = statsResult?.stats ?? EMPTY_ORDER_STATS;

  useEffect(() => {
    if (!isOpen || activeTab !== 'orders' || ordersView !== 'tracking') return;
    let active = true;
    const controller = new AbortController();
    setOrdersLoading(true); setOrdersError('');
    void fetchOrdersPage(supabase, ordersPage, controller.signal, orderFilters).then(result => {
      if (!active) return;
      const lastPage = Math.max(0, Math.ceil(result.total / ORDER_PAGE_SIZE) - 1);
      if (ordersPage > lastPage) { setOrdersPage(lastPage); return; }
      setOrders(result.orders); setPageResult({ key: pageKey, total: result.total });
    }).catch(() => {
      if (active) setOrdersError('تعذر تحميل صفحة الطلبات. حاول مرة أخرى.');
    }).finally(() => { if (active) setOrdersLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [isOpen, activeTab, ordersView, pageKey]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'orders' || ordersView !== 'reports') return;
    let active = true;
    const controller = new AbortController();
    setStatsLoading(true); setStatsError('');
    void (async () => {
      try {
        const range = orderDateRange(filterType, periodValue);
        const result = await fetchOrderStats(supabase, range, controller.signal);
        if (active) setStatsResult({ key: statsKey, stats: result });
      } catch {
        if (active) setStatsError('تعذر تحميل إحصائيات الفترة. تأكد من التاريخ وحاول مرة أخرى.');
      } finally { if (active) setStatsLoading(false); }
    })();
    return () => { active = false; controller.abort(); };
  }, [isOpen, activeTab, ordersView, statsKey]);
  useEffect(() => () => exportController.current?.abort(), []);

  const updateOrderStatus = async (id: string, status: StoredOrder['status'], code?: string) => {
    setActionError('');
    try {
      if (status === 'completed' && code !== undefined) {
        const {data,error}=await supabase.rpc('confirm_chicky_wa',{p_id:id,p_code:code});
        if(error) throw error;
        if(data!=='confirmed' && data!=='already'){
          setActionError(data==='wrong'?'الكود غير صحيح. راجع رقم الطلب والكود في رسالة واتساب.':data==='wait'?'محاولات كثيرة. انتظر خمس دقائق.':'الطلب مغلق أو غير متاح.');
          return;
        }
      } else if (status === 'completed') {
        const { data, error } = await supabase.rpc('complete_chicky_order', { p_id: id });
        if (error) throw error;
        if (data !== true) {
          setActionError('لم يكتمل الطلب. حدّث القائمة وتحقق من حالته.');
          setOrdersRefresh(value => value + 1);
          return;
        }
      } else {
        const { error } = await supabase.from('orders').update({ status }).eq('id', id);
        if (error) throw error;
      }
      setOrdersRefresh(value => value + 1);
      setOrders(previous => previous.map(order => order.id === id ? { ...order, status } : order));
    } catch (err: any) {
      const code = /^[A-Z0-9]{5,10}$/.test(err?.code) ? err.code : '';
      const reason = /^(permission denied for (table|function|schema) [a-z_]+|Administrator access required)$/.test(err?.message) ? err.message : '';
      setActionError(['تعذر تغيير حالة الطلب. حاول مرة أخرى.', code, reason].filter(Boolean).join(' '));
    }
  };


  const [isProductFormOpen, setIsProductFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Partial<Product> | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(false);
  const productFileInputRef = useRef<HTMLInputElement>(null);

  const logoRedFileInputRef = useRef<HTMLInputElement>(null);
  const logoWhiteFileInputRef = useRef<HTMLInputElement>(null);

  const [isBannerFormOpen, setIsBannerFormOpen] = useState(false);
  const [editingBanner, setEditingBanner] = useState<Partial<HeroBanner> | null>(null);
  const bannerFileInputRef = useRef<HTMLInputElement>(null);

  const pendingCategoryId = useRef<string | null>(null);
  const pendingTagId = useRef<string | null>(null);
  const pendingBannerId = useRef<string | null>(null);
  const pendingAreaId = useRef<string | null>(null);
  const [newCat, setNewCat] = useState({ en: '', ar: '' });
  const [newTag, setNewTag] = useState({ en: '', ar: '' });

  const [drawingMode, setDrawingMode] = useState(false);
  const [currentPolygonPoints, setCurrentPolygonPoints] = useState<[number, number][]>([]);
  const [newArea, setNewArea] = useState<Partial<Area>>({ nameEn: '', nameAr: '', fee: 0 });
  const [selectedAreaId, setSelectedAreaId] = useState<string | null>(null);


  const [localFilterLabelEn, setLocalFilterLabelEn] = useState(config.filterLabelEn || '');
  const [localFilterLabelAr, setLocalFilterLabelAr] = useState(config.filterLabelAr || '');

  useEffect(() => {
    // This component also exists on the storefront; only admins need these requests.
    if (!isOpen) return;
    const orderAlert = new Audio('/audio/order-alert.mp3');
    orderAlert.volume = 1;
    orderAlert.preload = 'auto';

    // 3. Fetch Promo Codes
    const fetchPromoCodes = async () => {
      try {
        const { data, error } = await supabase.from('promo_codes').select('*').order('created_at', { ascending: false });
        if (error) throw error;
        if (data) setPromoCodes(data);
      } catch { setActionError('تعذر تحميل أكواد الخصم. راجع الاتصال.'); }
    };
    fetchPromoCodes();

    // 2. Real-time Subscription
    const channel = supabase
      .channel('realtime_admin')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, payload => {
        // Refresh bounded pages and independent totals instead of growing a local list.
        setOrdersRefresh(value => value + 1);
        if (payload.eventType === 'INSERT') {
          orderAlert.currentTime = 0;
          orderAlert.play().catch(() => { });
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'promo_codes' }, () => {
        fetchPromoCodes();
      })
      .subscribe();

    return () => {
      orderAlert.pause();
      orderAlert.currentTime = 0;
      supabase.removeChannel(channel);
    };
  }, [isOpen]);

  const adminMapRef = useRef<any>(null);
  const drawingLayerRef = useRef<any>(null);
  const ghostLayerRef = useRef<any>(null);
  const existingZonesLayerRef = useRef<any>(null);
  const drawingModeRef = useRef(false);

  useEffect(() => { drawingModeRef.current = drawingMode; }, [drawingMode]);

  useEffect(() => {
    setLocalFilterLabelEn(config.filterLabelEn || '');
    setLocalFilterLabelAr(config.filterLabelAr || '');
  }, [config.filterLabelEn, config.filterLabelAr]);

  const drawingPointsRef = useRef(currentPolygonPoints);
  drawingPointsRef.current = currentPolygonPoints;
  const mapColorRef = useRef(config.theme.primaryColor);
  mapColorRef.current = config.theme.primaryColor;
  const redrawDrawing = () => {
    if (!drawingLayerRef.current) return;
    drawingLayerRef.current.clearLayers();
    if (currentPolygonPoints.length > 0) {
      currentPolygonPoints.forEach((p) => {
        L.circleMarker(p, {
          radius: 6,
          color: config.theme.primaryColor,
          fillColor: '#FFF',
          fillOpacity: 1,
          weight: 3
        }).addTo(drawingLayerRef.current);
      });
      if (currentPolygonPoints.length > 1) {
        L.polyline(currentPolygonPoints, { color: config.theme.primaryColor, weight: 3 }).addTo(drawingLayerRef.current);
      }
      if (currentPolygonPoints.length > 2) {
        L.polygon(currentPolygonPoints, {
          color: config.theme.primaryColor,
          fillColor: config.theme.primaryColor,
          fillOpacity: 0.2
        }).addTo(drawingLayerRef.current);
      }
    }
  };
  useEffect(redrawDrawing, [currentPolygonPoints, config.theme.primaryColor]);

  useEffect(() => {
    if (activeTab === 'areas' && isOpen) {
      const timer = setTimeout(() => {
        if (!adminMapRef.current) {
          adminMapRef.current = L.map('admin-logistics-map').setView([30.0444, 31.2357], 11);
          L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png').addTo(adminMapRef.current);

          drawingLayerRef.current = L.layerGroup().addTo(adminMapRef.current);
          ghostLayerRef.current = L.layerGroup().addTo(adminMapRef.current);
          existingZonesLayerRef.current = L.layerGroup().addTo(adminMapRef.current);
          redrawDrawing();

          adminMapRef.current.on('click', (e: any) => {
            if (!drawingModeRef.current || configSaver.current!.isSaving()) return;
            setCurrentPolygonPoints(prev => [...prev, [e.latlng.lat, e.latlng.lng]]);
          });

          adminMapRef.current.on('mousemove', (e: any) => {
            if (!drawingModeRef.current || drawingPointsRef.current.length === 0) return;
            ghostLayerRef.current.clearLayers();
            const last = drawingPointsRef.current[drawingPointsRef.current.length - 1];
            L.polyline([last, [e.latlng.lat, e.latlng.lng]], {
              color: mapColorRef.current,
              dashArray: '5,10',
              opacity: 0.5
            }).addTo(ghostLayerRef.current);
          });
        }
        adminMapRef.current.invalidateSize();
        refreshExistingZones();
      }, 200);
      return () => clearTimeout(timer);
    }
  }, [activeTab, isOpen, config.areas, config.theme.primaryColor]);

  useEffect(() => () => disposeLeafletMap(adminMapRef, drawingLayerRef, ghostLayerRef, existingZonesLayerRef), [activeTab, isOpen]);

  const refreshExistingZones = () => {
    if (!existingZonesLayerRef.current) return;
    existingZonesLayerRef.current.clearLayers();
    config?.areas?.forEach(area => {
      if (area.points && area.points.length > 0) {
        const poly = L.polygon(area.points, {
          color: selectedAreaId === area.id ? config.theme.primaryColor : '#475569',
          weight: selectedAreaId === area.id ? 4 : 2,
          fillOpacity: selectedAreaId === area.id ? 0.3 : 0.1,
          fillColor: config.theme.primaryColor
        }).addTo(existingZonesLayerRef.current);

        poly.bindTooltip(area.nameAr + ' (' + area.fee + ' LE)', {
          permanent: false,
          direction: 'center',
          className: 'brand-tooltip font-black uppercase text-[10px]'
        });

        poly.on('click', () => setSelectedAreaId(area.id));
      }
    });
  };

  const uploadToSupabase = async (file: File, path: ImagePurpose): Promise<string | null> => {
    try {
      const optimized = await optimizeImage(file, path);
      const fileName = `${crypto.randomUUID()}_${optimized.name.replace(/[^a-zA-Z0-9.]/g, '_')}`;
      const { data, error } = await supabase.storage
        .from('menu-images')
        .upload(`${path}/${fileName}`, optimized, {
          cacheControl: IMAGE_CACHE_SECONDS,
          contentType: optimized.type,
          upsert: false,
        });

      if (error) throw error;

      const { data: { publicUrl } } = supabase.storage
        .from('menu-images')
        .getPublicUrl(`${path}/${fileName}`);

      return publicUrl;
    } catch (err) {
      console.error('Upload failed:', err);
      alert(err instanceof Error ? err.message : 'تعذّر رفع الصورة. راجع اتصالك وحالة Supabase Storage.');
      return null;
    }
  };

  useEffect(() => {
    refreshExistingZones();
  }, [selectedAreaId]);

  const focusOnArea = (area: Area) => {
    setSelectedAreaId(area.id);
    if (area.points && area.points.length > 0) {
      adminMapRef.current.fitBounds(L.polygon(area.points).getBounds(), { padding: [50, 50] });
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;

    setLoading(true);
    try {
      const productToSave = {
        ...editingProduct,
        id: editingProduct.id || 'p' + Date.now(),
        // Map 'image' to 'image_url' for the database if needed, 
        // but here we just ensure the object sent matches the table columns.
        // If the user wants 'image_url', we'll use that.
      };

      const { error } = await supabase
        .from('menu_items')
        .upsert(productToSave);

      if (error) throw error;

      // Update local state after successful Supabase save
      let newMenu: Product[];
      if (editingProduct.id) {
        newMenu = menu?.map(p => p.id === editingProduct.id ? productToSave as Product : p);
      } else {
        newMenu = [...menu, productToSave as Product];
      }
      onUpdateMenu(newMenu);
      setIsProductFormOpen(false);
    } catch (err: any) {
      console.error('Save failed:', err);
      alert('Failed to save product: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const syncConfig = (newConfig: SiteConfig) => configSaver.current!.save(newConfig);

  const handleSaveBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBanner || configSaver.current!.isSaving()) return;
    const id = editingBanner.id || pendingBannerId.current || 'b' + Date.now();
    pendingBannerId.current = id;
    const banner = { ...editingBanner, id } as HeroBanner;
    const banners = upsertConfigEntry(config.hero.banners, banner);
    if (await syncConfig({ ...config, hero: { banners } })) {
      pendingBannerId.current = null;
      setIsBannerFormOpen(false);
    }
  };

  const handleAddCategory = async () => {
    if (configSaver.current!.isSaving() || !newCat.en.trim() || !newCat.ar.trim()) return;
    const id = pendingCategoryId.current || 'cat_' + Date.now();
    pendingCategoryId.current = id;
    const category = { id, nameEn: newCat.en.trim(), nameAr: newCat.ar.trim() };
    const newLayout = upsertConfigEntry(config.layout, category);
    if (await syncConfig({ ...config, layout: newLayout })) {
      pendingCategoryId.current = null; setNewCat({ en: '', ar: '' });
    }
  };

  const handleAddTag = async () => {
    const en = newTag.en.trim(), ar = newTag.ar.trim();
    if (configSaver.current!.isSaving() || !en || !ar) return;
    const id = pendingTagId.current || 'tag_' + Date.now();
    pendingTagId.current = id;
    const tag = { id, nameEn: en, nameAr: ar };
    const tags = upsertConfigEntry(config.tags, tag);
    if (await syncConfig({ ...config, tags })) { pendingTagId.current = null; setNewTag({ en: '', ar: '' }); }
  };

  const moveCategory = (index: number, direction: 'up' | 'down') => {
    const newLayout = [...(config?.layout || [])];
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= newLayout.length) return;
    
    [newLayout[index], newLayout[targetIndex]] = [newLayout[targetIndex], newLayout[index]];
    syncConfig({ ...config, layout: newLayout });
  };

  const moveArea = (index: number, direction: 'up' | 'down') => {
    const newAreas = [...(config?.areas || [])];
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= newAreas.length) return;

    [newAreas[index], newAreas[targetIndex]] = [newAreas[targetIndex], newAreas[index]];
    syncConfig({ ...config, areas: newAreas });
  };

  const toggleProductTag = (tagName: string) => {
    if (!editingProduct) return;
    const currentTags = editingProduct.tags || [];
    const newTags = currentTags.includes(tagName)
      ? currentTags.filter(t => t !== tagName)
      : [...currentTags, tagName];
    setEditingProduct({ ...editingProduct, tags: newTags });
  };

  const handleFile = async (file: File, type: 'banner' | 'product' | 'logoRed' | 'logoWhite') => {
    if (!file.type.startsWith('image/')) return;

    setLoading(true);
    const publicUrl = await uploadToSupabase(file, type);
    setLoading(false);

    if (!publicUrl) return;

    if (type === 'banner' && editingBanner) { setEditingBanner({ ...editingBanner, image: publicUrl }); }
    else if (type === 'product' && editingProduct) { setEditingProduct({ ...editingProduct, image: publicUrl }); }
    else if (type === 'logoRed') { syncConfig({ ...config, header: { ...config.header, logoRed: publicUrl } }); }
    else if (type === 'logoWhite') { syncConfig({ ...config, header: { ...config.header, logoWhite: publicUrl } }); }
  };


  const requestClose = () => {
    if (configSaver.current!.isSaving()) { setActionError('انتظر انتهاء الحفظ قبل إغلاق لوحة الإدارة.'); return; }
    onClose();
  };
  const requestSignOut = () => {
    if (configSaver.current!.isSaving()) { setActionError('انتظر انتهاء الحفظ قبل تسجيل الخروج.'); return; }
    void onSignOut();
  };
  if (!isOpen) return null;

  const inputStyle = "w-full p-4 bg-white border-2 border-slate-200 rounded-2xl outline-none focus:border-red-600 transition-all font-black text-slate-900 text-base shadow-sm";
  const labelStyle = "text-[11px] font-black text-slate-900 uppercase tracking-[0.2em] mb-2.5 block ml-1";
  const cardStyle = "bg-white p-10 rounded-[3.5rem] border-2 border-slate-50 shadow-sm space-y-10";

  return (
    <>
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-0 md:p-6 dashboard-main-container">
      <div className="absolute inset-0 bg-slate-950/40 backdrop-blur-sm no-print" onClick={requestClose} />
      <div className="relative bg-slate-50 w-full h-full md:h-[95vh] md:rounded-[4rem] shadow-2xl flex flex-col overflow-hidden border-[12px] border-white no-print">

        <div className="admin-dashboard-header w-full bg-slate-50 border-b-2 border-slate-100 flex flex-wrap gap-3 items-center justify-between px-4 md:px-8 py-4 shrink-0">
          <div className="flex items-center gap-6">
            <div className="bg-red-600 p-3 rounded-2xl shadow-xl shadow-red-100 text-white">
              <Database size={24} />
            </div>
            <div>
              <h2 className="text-2xl font-black brand-font text-red-600 tracking-tighter uppercase leading-none">DASHBOARD</h2>
              <p className="hidden md:block text-[9px] font-black text-slate-400 uppercase tracking-[0.4em] mt-1">ADMIN V10.2 • TOP-BAR NAV</p>
            </div>
          </div>
          <div className="admin-dashboard-nav flex items-center gap-1 bg-slate-200/50 p-1 rounded-2xl overflow-x-auto max-w-full">
            <button onClick={() => setActiveTab('orders')} className={`flex items-center gap-2 px-3 md:px-5 py-3 rounded-xl text-[10px] font-black tracking-widest transition-all ${activeTab === 'orders' ? 'bg-white text-red-600 shadow-xl' : 'text-slate-500 hover:bg-white'}`}><ListOrdered size={16} /> ORDERS</button>
            <button onClick={() => setActiveTab('marketing')} className={`flex items-center gap-2 px-3 md:px-5 py-3 rounded-xl text-[10px] font-black tracking-widest transition-all ${activeTab === 'marketing' ? 'bg-white text-red-600 shadow-xl' : 'text-slate-500 hover:bg-white'}`}><TagIcon size={16} /> MARKETING</button>
            <button onClick={() => setActiveTab('areas')} className={`flex items-center gap-2 px-3 md:px-5 py-3 rounded-xl text-[10px] font-black tracking-widest transition-all ${activeTab === 'areas' ? 'bg-white text-red-600 shadow-xl' : 'text-slate-500 hover:bg-white'}`}><Truck size={16} /> LOGISTICS</button>
            <button onClick={() => setActiveTab('builder')} className={`flex items-center gap-2 px-3 md:px-5 py-3 rounded-xl text-[10px] font-black tracking-widest transition-all ${activeTab === 'builder' ? 'bg-white text-red-600 shadow-xl' : 'text-slate-500 hover:bg-white'}`}><Settings2 size={16} /> BUILDER</button>
            <button onClick={() => setActiveTab('menu')} className={`flex items-center gap-2 px-3 md:px-5 py-3 rounded-xl text-[10px] font-black tracking-widest transition-all ${activeTab === 'menu' ? 'bg-white text-red-600 shadow-xl' : 'text-slate-500 hover:bg-white'}`}><Database size={16} /> MENU</button>
          </div>

          <div className="admin-dashboard-actions flex items-center gap-2 md:gap-4">
            <button onClick={requestSignOut} className="px-4 py-3 text-red-600 font-bold rounded-xl hover:bg-red-50">تسجيل الخروج</button>
            <button onClick={requestClose} className="hidden md:flex items-center gap-3 px-6 py-4 bg-red-50 text-red-600 rounded-[1.5rem] font-black text-[10px] uppercase tracking-widest hover:bg-red-600 hover:text-white transition-all shadow-sm group">
              <RotateCcw size={16} className="group-hover:-rotate-90 transition-transform" /> Back to App
            </button>
            <button onClick={requestClose} aria-label="إغلاق لوحة الإدارة" className="p-3 md:p-4 bg-slate-200 hover:bg-red-600 hover:text-white rounded-full transition-all text-slate-500">
              <X size={20} />
            </button>
          </div>
        </div>

        {configSaveStatus && <div role={configSaveStatus === 'error' ? 'alert' : 'status'} className="px-10 py-3 bg-slate-100 text-sm text-slate-800" dir="rtl">
          {configSaveStatus === 'saving' ? 'جاري حفظ الإعدادات…' : configSaveStatus === 'saved' ? 'تم حفظ الإعدادات.' : configSaveStatus === 'dirty' ? 'تعديلات غير محفوظة.' : 'تعذر حفظ الإعدادات. التعديلات ما زالت متاحة هنا؛ أعد المحاولة.'}
          {configSaveStatus === 'error' && <button onClick={() => void syncConfig(config)} className="mr-4 font-bold underline">إعادة الحفظ</button>}
        </div>}
        {actionError && <div role="alert" className="px-10 py-3 bg-red-50 text-red-700" dir="rtl">{actionError}<button onClick={() => setActionError('')} className="mr-4 underline">إغلاق</button></div>}
        <div className="flex-1 overflow-hidden flex flex-col bg-white">
          <div ref={ordersScrollRef} className="flex-1 overflow-y-auto no-scrollbar p-4 md:p-8 bg-slate-50/50">


            {activeTab === 'orders' && (
              <div className="space-y-6 animate-reveal pb-10">
                <div className="flex flex-wrap gap-2" role="tablist" aria-label="عرض الطلبات" dir="rtl" onKeyDown={event => {
                  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                  event.preventDefault();
                  const next = event.key === 'Home' ? 'tracking' : event.key === 'End' ? 'reports' : ordersView === 'tracking' ? 'reports' : 'tracking';
                  setOrdersView(next); document.getElementById(`orders-${next}-tab`)?.focus();
                }}>
                  <button role="tab" id="orders-tracking-tab" tabIndex={ordersView === 'tracking' ? 0 : -1} aria-controls="orders-tracking-panel" aria-selected={ordersView === 'tracking'} onClick={() => setOrdersView('tracking')} className={`admin-order-view-tab ${ordersView === 'tracking' ? 'admin-order-view-tab--active' : ''}`}><ListOrdered size={18} /> متابعة الطلبات</button>
                  <button role="tab" id="orders-reports-tab" tabIndex={ordersView === 'reports' ? 0 : -1} aria-controls="orders-reports-panel" aria-selected={ordersView === 'reports'} onClick={() => setOrdersView('reports')} className={`admin-order-view-tab ${ordersView === 'reports' ? 'admin-order-view-tab--active' : ''}`}><BarChart3 size={18} /> التقارير</button>
                </div>
                {ordersView === 'reports' ? <div role="tabpanel" id="orders-reports-panel" aria-labelledby="orders-reports-tab" className="space-y-6">
                <div className="flex flex-wrap gap-5 items-center justify-between bg-white p-5 md:p-8 rounded-3xl border border-slate-100 shadow-sm">
                  <div>
                    <h3 className="text-3xl font-black brand-font uppercase text-slate-900">Order Analytics</h3>
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mt-1">Viewing {filterType === 'day' ? 'Daily' : filterType === 'month' ? 'Monthly' : 'Yearly'} statistics · UTC calendar · excludes cancelled orders</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex bg-slate-100 p-1.5 rounded-xl">
                      <button onClick={() => setFilterType('day')} className={`px-4 py-2 rounded-lg text-[10px] font-black transition-all ${filterType === 'day' ? 'bg-white text-red-600 shadow-sm' : 'text-slate-400'}`}>DAILY</button>
                      <button onClick={() => setFilterType('month')} className={`px-4 py-2 rounded-lg text-[10px] font-black transition-all ${filterType === 'month' ? 'bg-white text-red-600 shadow-sm' : 'text-slate-400'}`}>MONTHLY</button>
                      <button onClick={() => setFilterType('year')} className={`px-4 py-2 rounded-lg text-[10px] font-black transition-all ${filterType === 'year' ? 'bg-white text-red-600 shadow-sm' : 'text-slate-400'}`}>YEARLY</button>
                    </div>
                    {filterType === 'month' ? (
                      <input 
                        type="month" 
                        value={selectedMonth} 
                        onChange={(e) => setSelectedMonth(e.target.value)}
                        className="bg-slate-50 border-2 border-slate-100 rounded-xl px-4 py-2 font-black text-xs text-slate-900 focus:border-red-600 outline-none transition-all"
                      />
                    ) : filterType === 'day' ? (
                      <input 
                        type="date" 
                        value={selectedDate} 
                        onChange={(e) => setSelectedDate(e.target.value)}
                        className="bg-slate-50 border-2 border-slate-100 rounded-xl px-4 py-2 font-black text-xs text-slate-900 focus:border-red-600 outline-none transition-all"
                      />
                    ) : (
                      <select
                        value={selectedYear}
                        onChange={(e) => setSelectedYear(e.target.value)}
                        className="bg-slate-50 border-2 border-slate-100 rounded-xl px-4 py-2 font-black text-xs text-slate-900 focus:border-red-600 outline-none transition-all"
                      >
                        {Array.from({ length: new Date().getFullYear() - 2024 + 1 }, (_, i) => 2024 + i).map(y => (
                          <option key={y} value={y.toString()}>{y}</option>
                        ))}
                      </select>
                    )}
                    <button 
                      disabled={exporting || !statsReady}
                      onClick={async () => {
                        if (exportController.current) return;
                        const controller = new AbortController();
                        exportController.current = controller; setExporting(true); setActionError('');
                        try {
                          const range = orderDateRange(filterType, periodValue);
                          const csvString = await exportOrdersCsv(supabase, range, controller.signal);
                          const dayName = filterType === 'day' ? new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(selectedDate)) : '';
                          const fileName = `Chicky_Report_${periodValue}${dayName ? '_' + dayName : ''}`;
                          const url = URL.createObjectURL(new Blob([csvString], { type: 'text/csv;charset=utf-8;' }));
                          const link = document.createElement('a');
                          link.href = url; link.download = `${fileName}.csv`; link.click();
                          setTimeout(() => URL.revokeObjectURL(url), 1000);
                        } catch {
                          if (!controller.signal.aborted) setActionError('تعذر إكمال التصدير. لم يتم تنزيل ملف جزئي؛ حاول مرة أخرى.');
                        } finally { exportController.current = null; setExporting(false); }
                      }}
                      className="bg-emerald-600 text-white px-8 py-4 rounded-2xl font-black text-[10px] uppercase tracking-widest shadow-xl shadow-emerald-200 hover:scale-105 transition-all flex items-center gap-3"
                    >
                      <FileSpreadsheet size={16} /> {exporting ? 'Exporting…' : 'Export Report'}
                    </button>
                  </div>
                </div>

                {!statsReady ? <div role={statsError ? 'alert' : 'status'} className="p-8 bg-white rounded-3xl text-slate-600">
                  {statsError || 'جاري تحميل إحصائيات كل طلبات الفترة…'}
                  {statsError && <button className="mr-4 underline" onClick={() => setOrdersRefresh(value => value + 1)}>إعادة المحاولة</button>}
                </div> : <>
                {/* Stats Grid */}
                <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
                   <div className="bg-white p-8 rounded-[3rem] border border-slate-100 shadow-sm">
                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-2">Confirmed sales</span>
                      <h4 className="text-3xl font-black text-slate-900 leading-none">{stats.totalRevenue} <span className="text-sm">LE</span></h4>
                   </div>
                   <div className="bg-white p-8 rounded-[3rem] border border-slate-100 shadow-sm">
                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-2">Confirmed orders</span>
                      <h4 className="text-3xl font-black text-slate-900 leading-none">{stats.totalOrders}</h4>
                   </div>
                   <div className="bg-white p-8 rounded-[3rem] border border-slate-100 shadow-sm">
                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-2">Top Area</span>
                      <h4 className="text-xl font-black text-red-600 leading-tight truncate">{stats.topArea ? stats.topArea[0] : 'N/A'}</h4>
                      <p className="text-[9px] font-bold text-slate-400 mt-1 uppercase">{stats.topArea ? stats.topArea[1].count : 0} Orders</p>
                   </div>
                   <div className="bg-white p-8 rounded-[3rem] border border-slate-100 shadow-sm">
                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-2">Best Seller</span>
                      <h4 className="text-xl font-black text-slate-900 leading-tight truncate">{stats.topItem ? stats.topItem[0] : 'N/A'}</h4>
                      <p className="text-[9px] font-bold text-slate-400 mt-1 uppercase">{stats.topItem ? stats.topItem[1] : 0} Sold</p>
                   </div>
                </div>

                {/* Area Breakdown Table */}
                <div className="bg-white p-10 rounded-[3.5rem] border border-slate-100 shadow-sm">
                   <h4 className="text-xl font-black brand-font uppercase text-slate-900 mb-8 flex items-center gap-4">
                     <MapIcon size={20} className="text-red-600" /> Orders per Area Breakdown
                   </h4>
                   <div className="space-y-4">
                      {Object.entries(stats.areaStats || {})?.map(([area, data]) => (
                        <div key={area} className="flex items-center justify-between p-4 bg-slate-50 rounded-2xl hover:bg-slate-100 transition-all">
                           <span className="font-black text-slate-900 text-sm uppercase">{area}</span>
                           <div className="flex items-center gap-8">
                              <div className="text-right">
                                 <span className="text-[9px] font-black text-slate-400 uppercase block leading-none">Count</span>
                                 <span className="text-sm font-black text-slate-900">{data.count}</span>
                              </div>
                              <div className="text-right min-w-[80px]">
                                 <span className="text-[9px] font-black text-slate-400 uppercase block leading-none">Revenue</span>
                                 <span className="text-sm font-black text-red-600">{data.revenue} LE</span>
                              </div>
                           </div>
                        </div>
                      ))}
                   </div>
                </div>

                </>}

                </div> : <div role="tabpanel" id="orders-tracking-panel" aria-labelledby="orders-tracking-tab">
                <section dir="rtl" className="space-y-5" aria-labelledby="order-tracking-title">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div><h3 id="order-tracking-title" className="text-2xl font-bold text-slate-900">متابعة الطلبات</h3><p className="text-sm text-slate-600 mt-2">الأحدث أولًا · الفلاتر تخص قائمة الطلبات فقط، والتقارير لها فترة مستقلة.</p></div>
                    <button className="admin-order-action" onClick={() => setOrdersRefresh(value => value + 1)} disabled={ordersLoading}><RotateCcw size={16} /> تحديث</button>
                  </div>
                  <button type="button" aria-expanded={filtersExpanded} aria-controls="order-filters-form" className="admin-order-action admin-order-mobile-filters" onClick={() => setFiltersExpanded(value => !value)}><Search size={16} /> {filtersExpanded ? 'إخفاء البحث والفلاتر' : 'بحث وتصفية الطلبات'}</button>
                  <form id="order-filters-form" className={`admin-order-filters ${filtersExpanded ? '' : 'admin-order-filters--collapsed'}`} onSubmit={event => { event.preventDefault(); setOrdersPage(0); setOrderFilters({ ...filterDraft }); setOrdersRefresh(value => value + 1); }}>
                    <label className="admin-order-filter admin-order-filter--search">بحث برقم الطلب أو الموبايل أو الاسم<input type="search" maxLength={100} value={filterDraft.search} onChange={event => setFilterDraft({ ...filterDraft, search: event.target.value })} placeholder="ابحث في كل الطلبات…" /></label>
                    <label className="admin-order-filter">الحالة<select value={filterDraft.status} onChange={event => setFilterDraft({ ...filterDraft, status: event.target.value as OrderFilters['status'] })}><option value="">كل الحالات</option><option value="pending">بانتظار التأكيد</option><option value="completed">مكتمل</option><option value="cancelled">ملغي</option></select></label>
                    <label className="admin-order-filter">المنطقة<input list="order-area-options" maxLength={100} value={filterDraft.area} onChange={event => setFilterDraft({ ...filterDraft, area: event.target.value })} placeholder="كل المناطق" /><datalist id="order-area-options">{Array.from(new Set(config.areas.flatMap(area => [area.nameAr, area.nameEn]).filter(Boolean))).map(name => <option key={name} value={name} />)}</datalist></label>
                    <label className="admin-order-filter">من تاريخ<input type="date" value={filterDraft.from} max={filterDraft.until || undefined} onChange={event => setFilterDraft({ ...filterDraft, from: event.target.value })} /></label>
                    <label className="admin-order-filter">إلى تاريخ<input type="date" value={filterDraft.until} min={filterDraft.from || undefined} onChange={event => setFilterDraft({ ...filterDraft, until: event.target.value })} /></label>
                    <div className="flex flex-wrap items-end gap-2"><button type="submit" className="admin-order-action admin-order-action--complete"><Search size={16} /> تطبيق</button><button type="button" className="admin-order-action" onClick={() => { setFilterDraft({ ...EMPTY_ORDER_FILTERS }); setOrderFilters({ ...EMPTY_ORDER_FILTERS }); setOrdersPage(0); }}>مسح الفلاتر</button></div>
                    <p className="text-xs text-slate-600 col-span-full">التاريخ والوقت بتوقيت القاهرة، من بداية اليوم إلى نهايته. اضغط «تطبيق» لعرض النتائج.</p>
                  </form>
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <p role="status" className="text-sm text-slate-600">{ordersReady ? `${pageResult!.total} طلب مطابق · عرض ${orders.length ? ordersPage * ORDER_PAGE_SIZE + 1 : 0}–${ordersPage * ORDER_PAGE_SIZE + orders.length}` : 'جاري تحميل النتائج…'}{Object.values(orderFilters).some(Boolean) && ' · فلاتر مطبّقة'}</p>
                    <nav aria-label="صفحات الطلبات" className="flex items-center gap-3 text-sm"><button className="admin-order-action" disabled={ordersPage === 0 || !ordersReady} onClick={() => setOrdersPage(value => Math.max(0, value - 1))}>السابق</button><span>صفحة {ordersPage + 1} / {ordersReady ? Math.max(1, Math.ceil(pageResult!.total / ORDER_PAGE_SIZE)) : '…'}</span><button className="admin-order-action" disabled={!ordersReady || (ordersPage + 1) * ORDER_PAGE_SIZE >= (pageResult?.total || 0)} onClick={() => setOrdersPage(value => value + 1)}>التالي</button></nav>
                  </div>
                  {!ordersReady ? <div role={ordersError ? 'alert' : 'status'} className="p-6 bg-white rounded-2xl text-slate-700">{ordersError || 'جاري تحميل صفحة الطلبات…'}{ordersError && <button className="mr-4 underline" onClick={() => setOrdersRefresh(value => value + 1)}>إعادة المحاولة</button>}</div> : orders.length === 0 ? <div className="p-10 bg-white rounded-2xl text-center text-slate-600">لا توجد طلبات مطابقة للفلاتر الحالية.</div> : <div className="space-y-3">{orders.map(order => <AdminOrderCard key={order.id} order={order} onStatus={updateOrderStatus} />)}</div>}
                </section>
                </div>}
              </div>
            )}
            {activeTab === 'menu' && (
              <div className="space-y-10 animate-reveal pb-20">
                <div className="flex flex-col md:flex-row items-center justify-between gap-6 bg-white p-10 rounded-[3.5rem] border border-slate-100 shadow-sm">
                  <div className="relative w-full md:w-[400px]">
                    <Search className="absolute left-7 top-1/2 -translate-y-1/2 text-slate-400" size={24} />
                    <input placeholder="Search menu..." className={inputStyle + " pl-16 bg-slate-50 border-none h-18 text-lg font-bold"} value={searchTerm} onChange={e => setSearchTerm(e.target.value)} />
                  </div>
                  <button onClick={() => { setEditingProduct({ name: '', nameAr: '', price: 0, originalPrice: 0, category: config.layout[0]?.id || '', image: '', tags: [], description: '', descriptionAr: '' }); setIsProductFormOpen(true); }}
                    className="w-full md:w-auto bg-red-600 text-white font-black px-12 py-6 rounded-[2.5rem] flex items-center justify-center gap-4 uppercase text-sm tracking-widest shadow-2xl shadow-red-200 hover:scale-105 transition-all">
                    <Plus size={24} strokeWidth={4} /> Add New Item
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {menu?.filter(p => p.name.toLowerCase().includes(searchTerm.toLowerCase()) || p.nameAr.includes(searchTerm)).map(product => {
                    const cat = config?.layout?.find(c => c.id === product.category);
                    const hasDiscount = product.originalPrice && product.originalPrice > product.price;
                    return (
                      <div key={product.id} className="bg-white p-8 rounded-[3.5rem] border-2 border-slate-50 flex flex-col sm:flex-row items-center gap-10 group hover:border-red-600 transition-all shadow-sm relative overflow-hidden">
                        <div className="relative shrink-0">
                          <img src={product.image} className="w-28 h-28 rounded-[2.5rem] object-contain p-2 ring-4 ring-slate-50" />
                          {product.isSpicy && <div className="absolute -top-3 -left-3 bg-red-600 text-white p-2.5 rounded-2xl shadow-xl animate-pulse"><Flame size={18} fill="currentColor" /></div>}
                        </div>
                        <div className="flex-1 space-y-4 text-center sm:text-left">
                          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3">
                            <h4 className="font-black text-slate-900 uppercase text-xl leading-none">{product.name}</h4>
                            <span className="bg-red-50 text-red-600 text-[9px] font-black px-4 py-1.5 rounded-full uppercase tracking-[0.2em] border border-red-100">{cat?.nameEn}</span>
                          </div>
                          <div className="flex items-center justify-center sm:justify-start gap-6">
                            <div className="flex flex-col">
                              <span className="text-2xl font-black text-red-600">{product.price} LE</span>
                              {hasDiscount && product.originalPrice && product.originalPrice > 0 ? (
                                <span className="text-[10px] font-black text-slate-300 line-through uppercase">بدلاً من {product.originalPrice} LE</span>
                              ) : null}
                            </div>
                            <div className="h-8 w-px bg-slate-100 hidden sm:block" />
                            <div className="text-right">
                              <span className="text-lg font-black block leading-none font-arabic">{product.nameAr}</span>
                            </div>
                          </div>
                        </div>
                        <div className="flex sm:flex-col gap-3 shrink-0">
                          <button onClick={() => { setEditingProduct(product); setIsProductFormOpen(true); }} className="p-4 bg-slate-50 text-slate-300 hover:text-red-600 hover:bg-red-50 rounded-[1.5rem] transition-all"><Edit2 size={20} /></button>
                          <button onClick={async () => { if (confirm('Delete item?')) { try { const { error } = await supabase.from('menu_items').delete().eq('id', product.id); if (error) throw error; onUpdateMenu(menu.filter(p => p.id !== product.id)); } catch (err: any) { alert('Delete failed: ' + err.message); } } }} className="p-4 bg-slate-50 text-slate-300 hover:text-slate-900 hover:bg-slate-100 rounded-[1.5rem] transition-all"><Trash2 size={20} /></button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {activeTab === 'marketing' && (
              <div className="bg-white p-10 rounded-[3.5rem] border border-slate-100 shadow-sm space-y-10">
                <div className="flex flex-col md:flex-row items-end gap-6">
                  <div className="flex-1 space-y-4">
                    <label className={labelStyle}>Campaign Details</label>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <input className={inputStyle} placeholder="CODE10" value={newPromo.code} onChange={e => setNewPromo({...newPromo, code: e.target.value.toUpperCase()})} />
                      <select className={inputStyle} value={newPromo.discount_type} onChange={e => setNewPromo({...newPromo, discount_type: e.target.value})}>
                        <option value="percentage">PERCENTAGE %</option>
                        <option value="fixed">FIXED VALUE</option>
                      </select>
                      <input type="number" className={inputStyle} placeholder="Value" value={newPromo.discount_value} onChange={e => setNewPromo({...newPromo, discount_value: Number(e.target.value)})} />
                    </div>
                  </div>
                  <div className="w-full md:w-48 space-y-4">
                     <label className={labelStyle}>Min Order (LE)</label>
                     <input type="number" className={inputStyle} value={newPromo.min_order_value} onChange={e => setNewPromo({...newPromo, min_order_value: Number(e.target.value)})} />
                  </div>
                </div>
                
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 border-t pt-10">
                  <div className="space-y-6">
                    <div>
                      <h4 className="text-sm font-black text-slate-900 uppercase tracking-widest mb-1">1. Restrict to Categories</h4>
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-4">Optional - Select sections to apply discount</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {config?.layout?.map(cat => {
                        const isSelected = newPromo.applicable_categories?.includes(cat.id);
                        return (
                          <button
                            key={cat.id}
                            onClick={() => {
                              const next = isSelected 
                                ? newPromo.applicable_categories.filter((id: string) => id !== cat.id)
                                : [...(newPromo.applicable_categories || []), cat.id];
                              setNewPromo({ ...newPromo, applicable_categories: next });
                            }}
                            className={`px-4 py-2.5 rounded-xl text-[9px] font-black uppercase tracking-widest transition-all border-2 ${isSelected ? 'bg-red-600 border-red-600 text-white shadow-lg' : 'bg-slate-50 border-slate-100 text-slate-400 hover:border-red-100'}`}
                          >
                            {cat.nameEn}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-6">
                    <div>
                      <h4 className="text-sm font-black text-slate-900 uppercase tracking-widest mb-1">2. Restrict to Specific Items</h4>
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-4">Optional - Select individual products</p>
                    </div>
                    <div className="max-h-64 overflow-y-auto no-scrollbar grid grid-cols-1 gap-2 p-4 bg-slate-50 rounded-3xl border border-slate-100">
                      {menu?.map(p => {
                        const isSelected = newPromo.applicable_products?.includes(p.id);
                        return (
                          <button
                            key={p.id}
                            onClick={() => {
                              const next = isSelected 
                                ? newPromo.applicable_products.filter((id: string) => id !== p.id)
                                : [...(newPromo.applicable_products || []), p.id];
                              setNewPromo({ ...newPromo, applicable_products: next });
                            }}
                            className={`flex items-center gap-3 p-3 rounded-2xl transition-all border-2 ${isSelected ? 'bg-white border-red-600 shadow-sm' : 'bg-transparent border-transparent opacity-60 hover:opacity-100'}`}
                          >
                            <img src={p.image} className="w-8 h-8 rounded-lg object-contain" />
                            <span className="text-[10px] font-black uppercase text-slate-900 truncate">{p.name}</span>
                            {isSelected && <CheckCircle2 size={14} className="text-red-600 ml-auto" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <button 
                  onClick={async () => {
                    if (!newPromo.code) return;
                    setActionError('');
                    try {
                    const { data, error } = await supabase.from('promo_codes').upsert(newPromo).select().single();
                    if (error) throw error;
                    setPromoCodes(prev => [data, ...prev.filter(p => p.code !== data.code)]);
                    setNewPromo({ code: '', discount_type: 'percentage', discount_value: 0, min_order_value: 0, applicable_categories: [], applicable_products: [] });
                    } catch { setActionError('تعذر حفظ كود الخصم. البيانات ما زالت في النموذج؛ حاول مرة أخرى.'); }
                  }}
                  className="w-full bg-slate-950 text-white py-6 rounded-[2rem] font-black text-xs uppercase tracking-[0.2em] hover:bg-red-600 transition-all shadow-xl shadow-slate-200"
                >
                  Deploy New Campaign
                </button>


                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8 mt-10">
                  {promoCodes?.map(pc => (
                    <div key={pc.code} className="bg-white p-10 rounded-[3.5rem] shadow-xl border border-slate-100 flex flex-col justify-between">
                      <div className="flex justify-between items-start mb-10">
                        <div className="p-4 bg-slate-50 rounded-2xl"><TagIcon size={24} className="text-red-600" /></div>
                        <button 
                          onClick={async () => { if (!confirm('Delete promo?')) return; setActionError(''); try { const { error } = await supabase.from('promo_codes').delete().eq('code', pc.code); if (error) throw error; setPromoCodes(prev => prev.filter(p => p.code !== pc.code)); } catch { setActionError('تعذر حذف كود الخصم. حاول مرة أخرى.'); } }}
                          className="p-3 text-slate-300 hover:text-red-600 transition-colors"
                        >
                          <Trash2 size={24} />
                        </button>
                      </div>
                      <div>
                        <h4 className="text-3xl font-black text-slate-950 tracking-tight uppercase leading-none">{pc.code}</h4>
                        <div className="flex items-center gap-3 mt-4">
                           <span className="bg-green-100 text-green-700 text-[10px] font-black px-4 py-1.5 rounded-full uppercase tracking-widest">
                             {pc.discount_value}{pc.discount_type === 'percentage' ? '%' : ' LE'} OFF
                           </span>
                           {pc.min_order_value > 0 && (
                             <span className="bg-slate-100 text-slate-500 text-[10px] font-black px-4 py-1.5 rounded-full uppercase tracking-widest">
                               MIN {pc.min_order_value} LE
                             </span>
                           )}
                        </div>
                        {pc.applicable_categories && pc.applicable_categories.length > 0 && (
                          <div className="mt-4 flex flex-wrap gap-2">
                             {pc.applicable_categories?.map((catId: string) => (
                               <span key={catId} className="bg-red-50 text-red-600 text-[8px] font-black px-3 py-1 rounded-lg border border-red-100">
                                 {config?.layout?.find(c => c.id === catId)?.nameEn || catId}
                               </span>
                             ))}
                          </div>
                        )}
                        {pc.applicable_products && pc.applicable_products.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-2">
                             {pc.applicable_products?.map((prodId: string) => (
                               <span key={prodId} className="bg-slate-950 text-white text-[8px] font-black px-3 py-1 rounded-lg">
                                 {menu?.find(p => p.id === prodId)?.name || prodId}
                               </span>
                             ))}
                          </div>
                        )}
                      </div>
                      <div className="mt-10 pt-10 border-t-2 border-slate-50 flex items-center justify-between">
                         <div className="flex items-center gap-4">
                            <div className={`w-3 h-3 rounded-full ${pc.is_active ? 'bg-green-500 shadow-[0_0_10px_rgba(34,197,94,0.5)]' : 'bg-slate-300'}`}></div>
                            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{pc.is_active ? 'ACTIVE' : 'INACTIVE'}</span>
                         </div>
                         <button 
                           onClick={async () => { setActionError(''); try { const { data, error } = await supabase.from('promo_codes').update({ is_active: !pc.is_active }).eq('code', pc.code).select().single(); if (error) throw error; setPromoCodes(prev => prev.map(p => p.code === data.code ? data : p)); } catch { setActionError('تعذر تغيير حالة كود الخصم. حاول مرة أخرى.'); } }}
                           className="text-[10px] font-black text-red-600 hover:bg-red-50 px-4 py-2 rounded-xl uppercase tracking-widest"
                         >
                           TOGGLE STATUS
                         </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeTab === 'builder' && (
              <div className="flex gap-10 h-full animate-reveal pb-20">
                <div className="w-64 space-y-3 shrink-0">
                  <button onClick={() => setBuilderSubTab('branding')} className={`w-full text-left px-8 py-6 rounded-3xl text-[11px] font-black uppercase tracking-widest transition-all ${builderSubTab === 'branding' ? 'bg-red-600 text-white shadow-xl' : 'text-slate-500 hover:bg-white'}`}><ImageIcon size={16} className="inline mr-3" /> Visuals</button>
                  <button onClick={() => setBuilderSubTab('hero')} className={`w-full text-left px-8 py-6 rounded-3xl text-[11px] font-black uppercase tracking-widest transition-all ${builderSubTab === 'hero' ? 'bg-red-600 text-white shadow-xl' : 'text-slate-500 hover:bg-white'}`}><Sparkles size={16} className="inline mr-3" /> Hero Offers</button>
                  <button onClick={() => setBuilderSubTab('categories')} className={`w-full text-left px-8 py-6 rounded-3xl text-[11px] font-black uppercase tracking-widest transition-all ${builderSubTab === 'categories' ? 'bg-red-600 text-white shadow-xl' : 'text-slate-500 hover:bg-white'}`}><ListOrdered size={16} className="inline mr-3" /> Categories</button>
                  <button onClick={() => setBuilderSubTab('tags')} className={`w-full text-left px-8 py-6 rounded-3xl text-[11px] font-black uppercase tracking-widest transition-all ${builderSubTab === 'tags' ? 'bg-red-600 text-white shadow-xl' : 'text-slate-500 hover:bg-white'}`}><TagIcon size={16} className="inline mr-3" /> Tags & Filters</button>
                  <button onClick={() => setBuilderSubTab('social')} className={`w-full text-left px-8 py-6 rounded-3xl text-[11px] font-black uppercase tracking-widest transition-all ${builderSubTab === 'social' ? 'bg-red-600 text-white shadow-xl' : 'text-slate-500 hover:bg-white'}`}><Share2 size={16} className="inline mr-3" /> Social Links</button>
                </div>

                <div className="flex-1 space-y-8">
                  {builderSubTab === 'branding' && (
                    <div className="space-y-8 animate-reveal">
                      <div className={cardStyle}>
                        <h3 className="text-3xl font-black brand-font uppercase flex items-center gap-4 text-red-600 border-b pb-6"><Palette size={28} /> Brand Identity</h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
                          <div className="space-y-4">
                            <label className={labelStyle}>Standard Red Logo</label>
                            <div onClick={() => logoRedFileInputRef.current?.click()} className="relative w-full h-64 border-4 border-dashed rounded-[3.5rem] flex flex-col items-center justify-center cursor-pointer hover:border-red-600 transition-all bg-slate-50 overflow-hidden shadow-inner group">
                              <input type="file" ref={logoRedFileInputRef} className="hidden" accept="image/*" onChange={(e) => e.target.files && handleFile(e.target.files[0], 'logoRed')} />
                              {config.header.logoRed ? <img src={config.header.logoRed} className="h-32 object-contain group-hover:scale-105 transition-transform" /> : <Upload size={48} className="text-slate-300" />}
                            </div>
                          </div>
                          <div className="space-y-4">
                            <label className={labelStyle}>Alternate White Logo</label>
                            <div onClick={() => logoWhiteFileInputRef.current?.click()} className="relative w-full h-64 border-4 border-dashed rounded-[3.5rem] flex flex-col items-center justify-center cursor-pointer bg-slate-900 overflow-hidden shadow-2xl group">
                              <input type="file" ref={logoWhiteFileInputRef} className="hidden" accept="image/*" onChange={(e) => e.target.files && handleFile(e.target.files[0], 'logoWhite')} />
                              {config.header.logoWhite ? <img src={config.header.logoWhite} className="h-32 object-contain group-hover:scale-105 transition-transform" /> : <Upload size={48} className="text-slate-600" />}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                  {builderSubTab === 'hero' && (
                    <div className="space-y-8 animate-reveal">
                      <div className="flex justify-between items-center bg-white p-10 rounded-[3.5rem] shadow-sm border border-slate-100">
                        <h3 className="text-3xl font-black brand-font uppercase text-slate-900">Slider Campaigns</h3>
                        <button onClick={() => { pendingBannerId.current = null; setEditingBanner({ titleEn: '', titleAr: '', image: '', offerPrice: 0, originalPrice: 0, offerLabelEn: '', offerLabelAr: '', promoTagEn: '', promoTagAr: '' }); setIsBannerFormOpen(true); }}
                          className="bg-red-600 text-white px-10 rounded-[2rem] py-5 font-black text-xs uppercase tracking-[0.2em] shadow-2xl shadow-red-200">New Offer</button>
                      </div>
                      <div className="grid grid-cols-1 gap-6">
                        {config?.hero?.banners?.map(b => (
                          <div key={b.id} className="bg-white p-10 rounded-[3.5rem] border-2 border-slate-50 flex flex-col md:flex-row items-center justify-between shadow-sm group hover:border-red-600 transition-all">
                            <div className="flex flex-col md:flex-row items-center gap-10">
                              <div className="relative shrink-0">
                                <img src={b.image} className="w-64 h-32 object-cover rounded-3xl bg-slate-50 shadow-inner border" />
                              </div>
                              <div className="text-center md:text-left">
                                <h5 className="font-black text-xl text-slate-900 uppercase leading-none mb-2">Campaign Slide</h5>
                                <p className="text-xs font-bold text-red-600 flex items-center gap-2 justify-center md:justify-start">
                                  Linked to: {config?.layout?.find(c => c.id === b.targetCategoryId)?.nameEn || 'No Link'}
                                </p>
                              </div>
                            </div>
                            <div className="flex gap-4">
                              <button onClick={() => { pendingBannerId.current = null; setEditingBanner(b); setIsBannerFormOpen(true); }} className="p-5 bg-slate-50 text-slate-300 hover:text-red-600 rounded-[1.5rem] transition-all"><Edit2 size={24} /></button>
                              <button onClick={() => { if (confirm('Delete offer?')) { void syncConfig({ ...config, hero: { banners: config.hero.banners.filter(x => x.id !== b.id) } }); } }} className="p-5 bg-slate-50 text-slate-300 hover:text-slate-900 rounded-[1.5rem] transition-all"><Trash2 size={24} /></button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {builderSubTab === 'categories' && (
                    <div className="space-y-8 animate-reveal">
                      <div className={cardStyle}>
                        <h3 className="text-3xl font-black brand-font uppercase flex items-center gap-4 text-red-600 border-b pb-6"><ListOrdered size={28} /> Menu Sections</h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <input disabled={configBusy} className={inputStyle} placeholder="Name (EN)" value={newCat.en} onChange={e => setNewCat({ ...newCat, en: e.target.value })} />
                          <div className="flex gap-4">
                            <input disabled={configBusy} dir="rtl" className={inputStyle + " font-arabic"} placeholder="الاسم (AR)" value={newCat.ar} onChange={e => setNewCat({ ...newCat, ar: e.target.value })} />
                            <button onClick={handleAddCategory} className="bg-red-600 text-white px-8 rounded-2xl shadow-xl shadow-red-200 hover:scale-105 transition-all"><Plus size={24} /></button>
                          </div>
                        </div>
                        <div className="space-y-4 pt-6">
                          {config?.layout?.map((cat, idx) => (
                            <div key={cat.id} className="flex items-center justify-between p-8 bg-slate-50 rounded-[2.5rem] border border-slate-100 group hover:bg-white transition-all shadow-sm">
                              <div className="flex items-center gap-6">
                                <span className="w-10 h-10 bg-white rounded-2xl flex items-center justify-center font-black text-xs text-red-600 border-2 border-slate-100 shadow-sm">{idx + 1}</span>
                                <div><h5 className="font-black text-slate-900 uppercase text-lg leading-none mb-1">{cat.nameEn}</h5><p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{cat.nameAr}</p></div>
                              </div>
                              <div className="flex items-center gap-2">
                                <div className="flex flex-col gap-1 mr-2">
                                  <button 
                                    disabled={idx === 0}
                                    onClick={() => moveCategory(idx, 'up')}
                                    className={`p-1.5 rounded-lg transition-all ${idx === 0 ? 'text-slate-200 cursor-not-allowed' : 'text-slate-400 hover:text-red-600 hover:bg-red-50'}`}
                                  >
                                    <ChevronUp size={18} />
                                  </button>
                                  <button 
                                    disabled={idx === config.layout.length - 1}
                                    onClick={() => moveCategory(idx, 'down')}
                                    className={`p-1.5 rounded-lg transition-all ${idx === config.layout.length - 1 ? 'text-slate-200 cursor-not-allowed' : 'text-slate-400 hover:text-red-600 hover:bg-red-50'}`}
                                  >
                                    <ChevronDown size={18} />
                                  </button>
                                </div>
                                <button onClick={() => { if (confirm('Delete?')) { syncConfig({ ...config, layout: config.layout.filter(l => l.id !== cat.id) }); } }} className="p-4 text-slate-300 hover:text-slate-900 transition-all"><Trash2 size={20} /></button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                  {builderSubTab === 'tags' && (
                    <div className="space-y-8 animate-reveal">
                      <div className={cardStyle}>
                        <h3 className="text-3xl font-black brand-font uppercase flex items-center gap-4 text-red-600 border-b pb-6"><TagIcon size={28} /> Tags & Filters</h3>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 p-8 bg-slate-50 rounded-[3rem] border border-slate-100">
                          <div>
                            <label className={labelStyle}>Filter Bar Title (EN)</label>
                            <input
                              className={inputStyle}
                              value={localFilterLabelEn}
                              onChange={e => setLocalFilterLabelEn(e.target.value)}
                              onBlur={() => void syncConfig({ ...config, filterLabelEn: localFilterLabelEn })}
                            />
                          </div>
                          <div>
                            <label className={labelStyle}>عنوان شريط التصفية (AR)</label>
                            <input
                              dir="rtl"
                              className={inputStyle + " font-arabic"}
                              value={localFilterLabelAr}
                              onChange={e => setLocalFilterLabelAr(e.target.value)}
                              onBlur={() => void syncConfig({ ...config, filterLabelAr: localFilterLabelAr })}
                            />
                          </div>
                        </div>

                        <div className="pt-6">
                          <label className={labelStyle}>Manage Individual Tags</label>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
                            <input disabled={configBusy} className={inputStyle} placeholder="Tag Label (EN)" value={newTag.en} onChange={e => setNewTag({ ...newTag, en: e.target.value })} />
                            <div className="flex gap-4">
                              <input disabled={configBusy} dir="rtl" className={inputStyle + " font-arabic"} placeholder="اسم الوسم (AR)" value={newTag.ar} onChange={e => setNewTag({ ...newTag, ar: e.target.value })} />
                              <button onClick={handleAddTag} className="bg-red-600 text-white px-8 rounded-2xl shadow-xl shadow-red-200 hover:scale-105 transition-all"><Plus size={24} /></button>
                            </div>
                          </div>

                          <div className="space-y-4">
                            {config.tags.length === 0 && (
                              <div className="text-center py-10 bg-white rounded-[2rem] border-2 border-dashed border-slate-100 italic text-slate-400 font-medium font-arabic">
                                {config.branchStatus === 'open' ? 'لا يوجد وسوم مضافة حالياً. استخدم الحقول أعلاه لإضافة وسم جديد.' : 'No tags added yet. Use the fields above to create labels.'}
                              </div>
                            )}
                            {(config?.tags || []).map((tag) => (
                              <div key={tag.id} className="flex items-center justify-between p-6 bg-white rounded-[2rem] border-2 border-slate-50 hover:border-red-100 transition-all group">
                                <div className="flex items-center gap-4">
                                  <div className="p-3 bg-slate-50 rounded-xl text-slate-400 group-hover:text-red-600 transition-colors">
                                    <TagIcon size={18} />
                                  </div>
                                  <div>
                                    <h5 className="font-black text-slate-900 uppercase text-sm leading-none">{tag.nameEn}</h5>
                                    <p className="text-[10px] font-bold text-slate-400 mt-1 uppercase tracking-widest leading-none">{tag.nameAr}</p>
                                  </div>
                                </div>
                                <button onClick={() => syncConfig({ ...config, tags: config.tags.filter(t => t.id !== tag.id) })} className="p-3 text-slate-200 hover:text-red-600 transition-colors">
                                  <Trash2 size={20} />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                  {builderSubTab === 'social' && (
                    <div className="space-y-8 animate-reveal">
                      <div className={cardStyle}>
                        <h3 className="text-3xl font-black brand-font uppercase flex items-center gap-4 text-red-600 border-b pb-6"><Share2 size={28} /> Connections</h3>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                          <div className="relative"><Facebook className="absolute left-5 top-1/2 -translate-y-1/2 text-blue-600" size={24} /><input className={inputStyle + " pl-16"} value={config.footer.facebook} placeholder="Facebook Link" onChange={e => editConfig({ ...config, footer: { ...config.footer, facebook: e.target.value } })} onBlur={e => void syncConfig({ ...config, footer: { ...config.footer, facebook: e.currentTarget.value } })} /></div>
                          <div className="relative"><Instagram className="absolute left-5 top-1/2 -translate-y-1/2 text-pink-600" size={24} /><input className={inputStyle + " pl-16"} value={config.footer.instagram} placeholder="Instagram Link" onChange={e => editConfig({ ...config, footer: { ...config.footer, instagram: e.target.value } })} onBlur={e => void syncConfig({ ...config, footer: { ...config.footer, instagram: e.currentTarget.value } })} /></div>
                          <div className="relative"><TikTokIcon size={24} className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-900" /><input className={inputStyle + " pl-16"} value={config.footer.tiktok} placeholder="TikTok Link" onChange={e => editConfig({ ...config, footer: { ...config.footer, tiktok: e.target.value } })} onBlur={e => void syncConfig({ ...config, footer: { ...config.footer, tiktok: e.currentTarget.value } })} /></div>
                          <div className="relative md:col-span-3">
                            <MapPin className="absolute left-5 top-1/2 -translate-y-1/2 text-red-600" size={24} />
                            <input 
                              className={inputStyle + " pl-16"} 
                              value={config.footer.locationUrl || ''} 
                              placeholder="Google Maps Location URL" 
                              onChange={e => editConfig({ ...config, footer: { ...config.footer, locationUrl: e.target.value } })} onBlur={e => void syncConfig({ ...config, footer: { ...config.footer, locationUrl: e.currentTarget.value } })}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'areas' && (
              <div className="h-full flex flex-col lg:flex-row gap-8 animate-reveal pb-20 overflow-hidden">
                <div className="w-full lg:w-[450px] flex flex-col h-full bg-white rounded-[4rem] p-10 border border-slate-100 shadow-xl z-20 overflow-y-auto no-scrollbar relative shrink-0">
                  <div className="flex flex-col gap-4 mb-10 border-b pb-6">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-4">
                        <div className="bg-red-600 p-3.5 rounded-2xl shadow-xl shadow-red-200 text-white"><MapIcon size={24} /></div>
                        <h3 className="text-2xl font-black brand-font uppercase text-slate-900">Zone Manager</h3>
                      </div>
                      {drawingMode && (
                        <span className="flex items-center gap-2 bg-red-100 text-red-600 px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest animate-pulse">
                          <Navigation size={12} fill="currentColor" /> Drawing Active
                        </span>
                      )}
                    </div>

                    {/* Branch Status Toggle */}
                    <div className="flex items-center justify-between bg-white p-8 rounded-[2.5rem] border border-slate-100 mb-8 shadow-sm">
                      <div className="flex items-center gap-4">
                        <div className={`w-4 h-4 rounded-full ${config.branchStatus === 'open' ? 'bg-green-500 animate-pulse' : 'bg-red-600'}`} />
                        <h4 className="text-sm font-black uppercase tracking-widest text-slate-900 leading-none">
                          Branch Status: {config.branchStatus === 'open' ? 'Accepting Orders' : 'Closed'}
                        </h4>
                      </div>
                      <button
                        onClick={() => syncConfig({ ...config, branchStatus: config.branchStatus === 'open' ? 'closed' : 'open' })}
                        className={`px-8 py-3 rounded-2xl text-[10px] font-black uppercase tracking-[0.3em] transition-all shadow-lg ${config.branchStatus === 'open' ? 'bg-red-600 text-white shadow-red-100' : 'bg-green-600 text-white shadow-green-100'}`}
                      >
                        {config.branchStatus === 'open' ? 'Go Offline' : 'Go Online'}
                      </button>
                    </div>
                  </div>

                  {!drawingMode ? (
                    <div className="space-y-6">
                      <button onClick={() => { setDrawingMode(true); setCurrentPolygonPoints([]); setSelectedAreaId(null); }}
                        className="w-full bg-red-600 text-white font-black py-6 rounded-[2rem] flex items-center justify-center gap-4 uppercase tracking-widest text-xs shadow-2xl shadow-red-200 hover:scale-[1.02] transition-all active:scale-95">
                        <Plus size={20} strokeWidth={4} /> Draw New Territory
                      </button>

                      <div className="pt-4 space-y-4">
                        <div className="flex items-center justify-between px-2">
                          <span className="text-[11px] font-black text-slate-400 uppercase tracking-widest">Active Corridors ({config.areas.length})</span>
                          <BarChart3 size={16} className="text-slate-300" />
                        </div>
                        {config?.areas?.map(area => feeEdit?.id === area.id ? (
                          <form key={area.id} dir="rtl" className="rounded-3xl border-2 border-red-500 bg-white p-4 space-y-3 text-sm font-bold"
                            onKeyDown={e => { if (e.key === 'Escape' && !configBusy) { e.stopPropagation(); setFeeEdit(null); } }}
                            onSubmit={e => {
                              e.preventDefault();
                              if (editedFee === null || configBusy) return;
                              const areas = config.areas.map(item => item.id === area.id ? { ...item, fee: editedFee } : item);
                              setFeeEdit(null);
                              void syncConfig({ ...config, areas });
                            }}>
                            <label className="block">توصيل {area.nameAr} (جنيه)
                              <input autoFocus dir="ltr" inputMode="decimal" disabled={configBusy}
                                className="block mt-2 w-full rounded-xl border border-slate-300 px-3 py-2 text-right text-base focus:outline-red-600"
                                value={feeEdit.value} onFocus={e => e.target.select()}
                                onChange={e => setFeeEdit({ id: area.id, value: e.target.value })}
                                aria-invalid={editedFee === null} />
                            </label>
                            <p aria-live="polite" className={editedFee === null ? 'text-red-700' : 'text-slate-600'}>
                              {editedFee === null ? 'اكتب سعرًا من ٠ إلى ١٠ ملايين جنيه بحد أقصى رقمين بعد الفاصلة.' : editedFee === 0 ? 'توصيل مجاني' : 'السعر الحالي ' + area.fee + ' جنيه'}
                            </p>
                            <div className="flex gap-2">
                              <button disabled={configBusy || editedFee === null || editedFee === area.fee} className="flex-1 rounded-xl bg-red-600 text-white py-3 disabled:opacity-50">حفظ السعر</button>
                              <button type="button" className="rounded-xl bg-slate-100 px-4" onClick={() => setFeeEdit(null)}>إلغاء</button>
                            </div>
                          </form>
                        ) : (
                          <div key={area.id}
                            onClick={() => focusOnArea(area)}
                            className={`p-6 rounded-[2.5rem] border-2 transition-all cursor-pointer group flex items-center justify-between ${selectedAreaId === area.id ? 'bg-red-50 border-red-600 shadow-lg' : 'bg-slate-50 border-slate-100 hover:bg-white hover:border-slate-300'}`}>
                            <div className="flex items-center gap-5">
                              <div className="flex flex-col gap-1">
                                <button
                                  onClick={(e) => { e.stopPropagation(); moveArea(config.areas.indexOf(area), 'up'); }}
                                  disabled={config.areas.indexOf(area) === 0}
                                  className="p-1 text-slate-300 hover:text-red-600 disabled:opacity-10"
                                >
                                  <ChevronUp size={16} />
                                </button>
                                <button
                                  onClick={(e) => { e.stopPropagation(); moveArea(config.areas.indexOf(area), 'down'); }}
                                  disabled={config.areas.indexOf(area) === config.areas.length - 1}
                                  className="p-1 text-slate-300 hover:text-red-600 disabled:opacity-10"
                                >
                                  <ChevronDown size={16} />
                                </button>
                              </div>
                              <div className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-colors ${selectedAreaId === area.id ? 'bg-red-600 text-white shadow-xl shadow-red-100' : 'bg-white text-slate-400 border border-slate-100'}`}>
                                <Navigation size={20} className={selectedAreaId === area.id ? '' : 'rotate-45'} />
                              </div>
                              <div>
                                <h5 className={`font-black uppercase text-base leading-none mb-1 ${selectedAreaId === area.id ? 'text-red-600' : 'text-slate-900'}`}>{area.nameAr}</h5>
                                <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest">{area.nameEn} • {area.fee} LE Fee</p>
                                <button type="button" disabled={configBusy || feeEdit !== null} aria-label={'تعديل سعر التوصيل لمنطقة ' + area.nameAr}
                                  className="mt-1 inline-flex items-center gap-1 rounded-lg bg-red-50 px-2 py-2 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-40"
                                  onClick={e => { e.stopPropagation(); setFeeEdit({ id: area.id, value: String(area.fee) }); }}>
                                  <Edit2 size={14} /> تعديل السعر
                                </button>
                              </div>
                            </div>
                            <button onClick={(e) => { e.stopPropagation(); if(confirm('Delete area?')) syncConfig({ ...config, areas: config.areas.filter(a => a.id !== area.id) }); refreshExistingZones(); }}
                              className="p-3 text-slate-200 hover:text-red-600 hover:bg-white rounded-xl transition-all opacity-0 group-hover:opacity-100">
                              <Trash2 size={20} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-10 animate-reveal">
                      <div className="bg-slate-900 p-8 rounded-[3rem] text-white space-y-8 shadow-2xl">
                        <div>
                          <label className="text-[10px] font-black text-red-500 uppercase tracking-widest mb-3 block">1. Identity Information</label>
                          <div className="space-y-4">
                            <input disabled={configBusy} className="w-full bg-white/5 border border-white/10 p-4 rounded-2xl text-white font-black outline-none focus:border-red-600 transition-all placeholder:text-white/20" placeholder="Territory Name (EN)" value={newArea.nameEn} onChange={e => setNewArea({ ...newArea, nameEn: e.target.value })} />
                            <input disabled={configBusy} dir="rtl" className="w-full bg-white/5 border border-white/10 p-4 rounded-2xl text-white font-black font-arabic outline-none focus:border-red-600 transition-all placeholder:text-white/20" placeholder="اسم المنطقة (AR)" value={newArea.nameAr} onChange={e => setNewArea({ ...newArea, nameAr: e.target.value })} />
                          </div>
                        </div>
                        <div>
                          <label className="text-[10px] font-black text-red-500 uppercase tracking-widest mb-3 block">2. Pricing Rules</label>
                          <div className="relative">
                            <div className="absolute left-5 top-1/2 -translate-y-1/2 text-white/30 font-black text-xs">LE</div>
                            <input disabled={configBusy} type="number" className="w-full bg-white/5 border border-white/10 p-4 pl-12 rounded-2xl text-white font-black outline-none focus:border-red-600 transition-all placeholder:text-white/20" placeholder="Flat Delivery Fee" value={newArea.fee || ''} onChange={e => setNewArea({ ...newArea, fee: Number(e.target.value) })} />
                          </div>
                        </div>
                        <div className="pt-4 border-t border-white/10 space-y-4">
                          <p className="text-[9px] font-black text-white/40 uppercase text-center italic tracking-widest">Click 3 or more points on the map to define boundaries</p>
                          <div className="grid grid-cols-2 gap-4">
                            <button disabled={configBusy} onClick={() => { setDrawingMode(false); setCurrentPolygonPoints([]); ghostLayerRef.current?.clearLayers(); }}
                              className="bg-white/5 text-white/60 font-black py-4 rounded-2xl hover:bg-white/10 transition-all uppercase text-[10px] tracking-widest">Discard</button>
                            <button disabled={configSaveStatus === 'saving' || currentPolygonPoints.length < 3 || !newArea.nameEn || !newArea.nameAr}
                              onClick={async () => {
                                if (configSaver.current!.isSaving()) return;
                                const id = pendingAreaId.current || 'a' + Date.now();
                                pendingAreaId.current = id;
                                if (!await syncConfig({
                                  ...config, 
                                  areas: upsertConfigEntry(config.areas, { ...newArea, id, points: currentPolygonPoints } as Area)
                                })) return;
                                setDrawingMode(false); 
                                setCurrentPolygonPoints([]); 
                                pendingAreaId.current = null;
                                setNewArea({ nameEn: '', nameAr: '', fee: 0 }); // Reset form
                                refreshExistingZones(); 
                              }}
                              className="bg-red-600 text-white font-black py-4 rounded-2xl shadow-xl shadow-red-900/40 transition-all uppercase text-[10px] tracking-widest disabled:opacity-20 flex items-center justify-center gap-2">
                              <Check size={16} strokeWidth={4} /> Save Zone
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="p-8 bg-red-50 rounded-[3rem] border border-red-100 flex items-start gap-4">
                        <Info size={24} className="text-red-600 shrink-0" />
                        <p className="text-[11px] font-bold text-red-900 leading-relaxed uppercase">The system uses Geofencing technology. Only orders placed inside these boundaries will be accepted at these rates.</p>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex-1 relative bg-slate-200 rounded-[4.5rem] overflow-hidden border-[10px] border-white shadow-2xl shadow-slate-200 group">
                  <div id="admin-logistics-map" className="absolute inset-0 w-full h-full"></div>

                  {drawingMode && (
                    <div className="absolute top-10 left-1/2 -translate-x-1/2 z-20 bg-white/95 backdrop-blur-md px-10 py-5 rounded-[2.5rem] shadow-2xl border-4 border-red-600 flex items-center gap-6 animate-reveal">
                      <div className="w-10 h-10 bg-red-600 text-white rounded-full flex items-center justify-center font-black animate-bounce">{currentPolygonPoints.length}</div>
                      <div className="flex flex-col">
                        <span className="text-sm font-black text-slate-900 uppercase leading-none mb-1">Point Capturing Mode</span>
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Mark territory on the satellite grid</span>
                      </div>
                      <button disabled={configBusy} onClick={() => { if (!configSaver.current!.isSaving()) setCurrentPolygonPoints(prev => prev.slice(0, -1)); }} className="p-3 bg-slate-100 hover:bg-red-100 text-slate-400 hover:text-red-600 rounded-2xl transition-all">
                        <RotateCcw size={20} />
                      </button>
                    </div>
                  )}

                  {!drawingMode && (
                    <div className="absolute bottom-10 right-10 z-20 flex flex-col gap-3">
                      <button onClick={() => adminMapRef.current?.setView([30.0444, 31.2357], 11)} className="bg-white p-4 rounded-2xl shadow-2xl text-slate-900 hover:text-red-600 transition-all active:scale-90 border border-slate-100">
                        <MapPin size={28} />
                      </button>
                      <button disabled={configBusy} onClick={() => { if (!configSaver.current!.isSaving()) setDrawingMode(true); }} className="bg-red-600 text-white p-4 rounded-2xl shadow-2xl hover:bg-slate-900 transition-all active:scale-90 shadow-red-200">
                        <Plus size={28} strokeWidth={4} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

          </div>
        </div>

        {isProductFormOpen && editingProduct && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-6">
            <div className="absolute inset-0 bg-slate-950/95 backdrop-blur-3xl" onClick={() => setIsProductFormOpen(false)} />
            <form onSubmit={handleSaveProduct} className="relative bg-white w-full max-w-4xl rounded-[4rem] p-12 shadow-2xl animate-scale-up space-y-12 overflow-y-auto max-h-[90vh] no-scrollbar border-[12px] border-white">
              <div className="flex justify-between items-center mb-4 sticky top-0 bg-white z-10 py-6 border-b-4 border-slate-50"><h3 className="text-4xl font-black brand-font text-slate-900 uppercase leading-none">Manage Product</h3><button type="button" onClick={() => setIsProductFormOpen(false)} className="text-slate-300 hover:text-red-600 transition-all"><X size={48} /></button></div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-10">
                <div className="md:col-span-1">
                  <label className={labelStyle}>Visual Asset</label>
                  <div onClick={() => productFileInputRef.current?.click()} className="relative w-full aspect-square border-4 border-dashed rounded-[3rem] flex flex-col items-center justify-center cursor-pointer transition-all bg-slate-50 overflow-hidden hover:border-red-600 shadow-inner group">
                    {editingProduct.image ? <img src={editingProduct.image} className="h-full w-full object-cover group-hover:scale-110 transition-transform" /> : <Upload size={64} className="text-slate-200" />}
                    <input type="file" ref={productFileInputRef} className="hidden" accept="image/*" onChange={(e) => e.target.files && handleFile(e.target.files[0], 'product')} />
                  </div>
                </div>
                <div className="md:col-span-2 space-y-10">
                  <div className="grid grid-cols-2 gap-8">
                    <div><label className={labelStyle}>Name (EN)</label><input className={inputStyle} value={editingProduct.name} onChange={e => setEditingProduct({ ...editingProduct, name: e.target.value })} required /></div>
                    <div><label className={labelStyle}>الاسم (AR)</label><input dir="rtl" className={inputStyle + " font-arabic font-black"} value={editingProduct.nameAr} onChange={e => setEditingProduct({ ...editingProduct, nameAr: e.target.value })} required /></div>
                  </div>
                  <div className="grid grid-cols-2 gap-8">
                    <div><label className={labelStyle}>Selling Price (LE)</label><input type="number" className={inputStyle + " text-3xl font-black text-red-600"} value={editingProduct.price} onChange={e => setEditingProduct({ ...editingProduct, price: Number(e.target.value) })} required /></div>
                    <div><label className={labelStyle}>Instead of (Old Price)</label><input type="number" className={inputStyle + " text-xl text-slate-300 font-bold"} value={editingProduct.originalPrice || ''} placeholder="LE" onChange={e => setEditingProduct({ ...editingProduct, originalPrice: Number(e.target.value) })} /></div>
                  </div>
                  <div><label className={labelStyle}>Category</label><select className={inputStyle} value={editingProduct.category} onChange={e => setEditingProduct({ ...editingProduct, category: e.target.value })}>{config?.layout?.map(c => <option key={c.id} value={c.id}>{c.nameEn}</option>)}</select></div>
                </div>
              </div>

              {/* TAG ASSIGNMENT SECTION */}
              <div className="bg-slate-50 p-10 rounded-[3rem] border-2 border-slate-100 space-y-6">
                <div className="flex items-center gap-4">
                  <TagIcon size={24} className="text-red-600" />
                  <h4 className="text-lg font-black brand-font uppercase tracking-tight text-slate-900">Product Labels & Badges</h4>
                </div>
                <div className="flex flex-wrap gap-3">
                  {config?.tags?.map(tag => {
                    const isActive = editingProduct.tags?.includes(tag.nameEn);
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        onClick={() => toggleProductTag(tag.nameEn)}
                        className={`px-6 py-3 rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all flex items-center gap-2 border-2 ${isActive ? 'bg-red-600 border-red-600 text-white shadow-xl shadow-red-200 scale-105' : 'bg-white border-slate-200 text-slate-400 hover:border-red-600 hover:text-red-600'}`}
                      >
                        {isActive && <CheckCircle2 size={14} />}
                        {tag.nameEn}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest pl-2">Items tagged with these labels will show up when customers use the filter menu.</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-10 pt-10 border-t-2 border-slate-50">
                <div><label className={labelStyle}>Description (EN)</label><textarea className={inputStyle + " h-32 resize-none font-bold"} value={editingProduct.description} onChange={e => setEditingProduct({ ...editingProduct, description: e.target.value })} /></div>
                <div><label className={labelStyle}>الوصف (AR)</label><textarea dir="rtl" className={inputStyle + " h-32 resize-none font-arabic font-black"} value={editingProduct.descriptionAr} onChange={e => setEditingProduct({ ...editingProduct, descriptionAr: e.target.value })} /></div>
              </div>
              <div className="flex flex-wrap items-center gap-10 p-10 bg-slate-50 rounded-[3rem] border-4 border-white shadow-inner">
                <label className="flex items-center gap-5 text-sm font-black uppercase cursor-pointer group"><input type="checkbox" checked={editingProduct.isSpicy} onChange={e => setEditingProduct({ ...editingProduct, isSpicy: e.target.checked })} className="w-8 h-8 rounded-xl accent-red-600" /> <span className="group-hover:text-red-600">🔥 Hot & Spicy Item</span></label>
                <label className="flex items-center gap-5 text-sm font-black uppercase cursor-pointer group"><input type="checkbox" checked={editingProduct.spicinessOption} onChange={e => setEditingProduct({ ...editingProduct, spicinessOption: e.target.checked })} className="w-8 h-8 rounded-xl accent-red-600" /> <span className="group-hover:text-red-600">🍗 Allow Customer Choice</span></label>

                {(editingProduct.category === 'sandwiches' || editingProduct.category === 'sides') && (
                  <label className="flex items-center gap-5 text-sm font-black uppercase cursor-pointer group"><input type="checkbox" checked={editingProduct.hasSizes} onChange={e => {
                    const checked = e.target.checked;
                    let defaultSizes: ProductSize[] = [];

                    if (checked) {
                      if (editingProduct.category === 'sides') {
                        defaultSizes = [
                          { id: 'medium', nameEn: 'Medium', nameAr: 'وسط', price: editingProduct.price || 0 },
                          { id: 'large', nameEn: 'Large', nameAr: 'كبير', price: Math.round((editingProduct.price || 0) * 1.4) }
                        ];
                      } else {
                        defaultSizes = [
                          { id: 'normal', nameEn: 'Normal', nameAr: 'نورمال', price: editingProduct.price || 0 },
                          { id: 'duo', nameEn: 'Duo', nameAr: 'ديو', price: Math.round((editingProduct.price || 0) * 1.5) },
                          { id: 'triple', nameEn: 'Triple', nameAr: 'تريبل', price: Math.round((editingProduct.price || 0) * 2) }
                        ];
                      }
                    }

                    setEditingProduct({ ...editingProduct, hasSizes: checked, sizes: checked ? defaultSizes : [] });
                  }} className="w-8 h-8 rounded-xl accent-red-600" /> <span className="group-hover:text-red-600">📏 Multi-Size Options</span></label>
                )}
              </div>

              {/* Modifiers / Extras Section */}
              <div className="p-10 bg-slate-50 rounded-[3rem] border-2 border-slate-100 space-y-8">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-4">
                    <Plus size={24} className="text-red-600" />
                    <h4 className="text-lg font-black brand-font uppercase tracking-tight text-slate-900">Customization Extras</h4>
                  </div>
                  <button 
                    type="button" 
                    onClick={() => {
                      const newMods = [...(editingProduct.modifiers || []), { id: 'm_'+Date.now(), nameEn: '', nameAr: '', price: 0 }];
                      setEditingProduct({...editingProduct, modifiers: newMods});
                    }}
                    className="bg-slate-900 text-white px-6 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest"
                  >
                    + Add Extra
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-4">
                  {(editingProduct.modifiers || []).map((mod, idx) => (
                    <div key={mod.id} className="grid grid-cols-1 md:grid-cols-4 gap-4 bg-white p-4 rounded-2xl shadow-sm border border-slate-100 items-end">
                      <div className="md:col-span-1"><label className="text-[9px] font-black text-slate-400 uppercase mb-1 block">Name EN</label><input className={inputStyle + " h-10 text-xs"} value={mod.nameEn} onChange={e => {
                        const newMods = [...(editingProduct.modifiers || [])];
                        newMods[idx].nameEn = e.target.value;
                        setEditingProduct({...editingProduct, modifiers: newMods});
                      }} /></div>
                      <div className="md:col-span-1"><label className="text-[9px] font-black text-slate-400 uppercase mb-1 block">الاسم AR</label><input dir="rtl" className={inputStyle + " h-10 text-xs font-arabic"} value={mod.nameAr} onChange={e => {
                        const newMods = [...(editingProduct.modifiers || [])];
                        newMods[idx].nameAr = e.target.value;
                        setEditingProduct({...editingProduct, modifiers: newMods});
                      }} /></div>
                      <div className="md:col-span-1"><label className="text-[9px] font-black text-slate-400 uppercase mb-1 block">Price</label><input type="number" className={inputStyle + " h-10 text-xs"} value={mod.price} onChange={e => {
                        const newMods = [...(editingProduct.modifiers || [])];
                        newMods[idx].price = Number(e.target.value);
                        setEditingProduct({...editingProduct, modifiers: newMods});
                      }} /></div>
                      <div className="md:col-span-1 flex justify-end"><button type="button" onClick={() => {
                        const newMods = editingProduct.modifiers?.filter((_, i) => i !== idx);
                        setEditingProduct({...editingProduct, modifiers: newMods});
                      }} className="p-2 text-red-500 hover:text-red-700 bg-red-50 rounded-lg"><X size={20} /></button></div>
                    </div>
                  ))}
                </div>
              </div>

              {editingProduct.hasSizes && (
                <div className="bg-slate-900 p-10 rounded-[3rem] space-y-8 animate-reveal">
                  <div className="flex items-center gap-4 text-white">
                    <Layers size={24} className="text-red-600" />
                    <h4 className="text-lg font-black brand-font uppercase tracking-tight">Size Variance Pricing</h4>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {editingProduct.sizes?.map((size, idx) => (
                      <div key={size.id} className="bg-white/5 border border-white/10 p-6 rounded-[2.5rem] space-y-4">
                        <div className="flex justify-between items-center text-white/50 text-[10px] font-black uppercase tracking-widest">
                          <span>{size.nameEn}</span>
                          <span className="font-arabic">{size.nameAr}</span>
                        </div>
                        <div className="relative">
                          <div className="absolute left-4 top-1/2 -translate-y-1/2 text-white/20 font-black text-xs">LE</div>
                          <input
                            type="number"
                            className="w-full bg-white/10 border border-white/10 p-4 pl-10 rounded-2xl text-white font-black outline-none focus:border-red-600"
                            value={size.price}
                            onChange={e => {
                              const newSizes = [...(editingProduct.sizes || [])];
                              newSizes[idx].price = Number(e.target.value);
                              setEditingProduct({ ...editingProduct, sizes: newSizes });
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="text-[10px] font-bold text-white/30 uppercase tracking-widest pl-2">When enabled, these prices will override the base price when selected by the customer.</p>
                </div>
              )}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-10 font-black uppercase text-2xl tracking-widest bg-slate-900 text-white rounded-[3rem] shadow-2xl hover:bg-red-600 transition-all flex items-center justify-center gap-6 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? <Loader2 className="animate-spin" size={32} /> : <Save size={32} />}
                {loading ? 'SAVING TO CLOUD...' : 'COMMIT TO LIVE MENU'}
              </button>
            </form>
          </div>
        )}

        {isBannerFormOpen && editingBanner && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-6">
            <div className="absolute inset-0 bg-slate-950/95 backdrop-blur-xl" onClick={() => { if (!configSaver.current!.isSaving()) setIsBannerFormOpen(false); }} />
            <form onSubmit={handleSaveBanner} className="relative bg-white w-full max-w-4xl rounded-[4rem] p-12 shadow-2xl animate-scale-up space-y-10 border-[12px] border-white overflow-y-auto max-h-[90vh] no-scrollbar">
              <fieldset disabled={configBusy || loading} className="contents space-y-10">
              <div className="flex justify-between items-center mb-4 py-6 border-b-4 border-slate-50"><h3 className="text-4xl font-black brand-font text-slate-900 uppercase leading-none">Slider Offer Setup</h3><button type="button" onClick={() => { if (!configSaver.current!.isSaving()) setIsBannerFormOpen(false); }} className="text-slate-300 hover:text-red-600 transition-all"><X size={48} /></button></div>
              <div className="space-y-4"><label className={labelStyle}>Banner Image (PNG Preferred)</label><div onClick={() => bannerFileInputRef.current?.click()} className="relative w-full h-72 border-4 border-dashed rounded-[3rem] flex flex-col items-center justify-center cursor-pointer bg-slate-50 overflow-hidden hover:border-red-600 shadow-inner group">{editingBanner.image ? <img src={editingBanner.image} className="h-full object-contain p-10 group-hover:scale-105 transition-transform" /> : <Upload size={64} className="text-slate-200" />}<input type="file" ref={bannerFileInputRef} className="hidden" accept="image/*" onChange={(e) => e.target.files && handleFile(e.target.files[0], 'banner')} /></div></div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-10 pt-6">
                <div className="space-y-6">
                   <div className="bg-blue-50 p-6 rounded-3xl border border-blue-100">
                     <div className="flex items-center gap-3 text-blue-800 mb-2">
                       <Info size={18} />
                       <span className="text-[10px] font-black uppercase tracking-widest">Image Content Only</span>
                     </div>
                     <p className="text-xs font-medium text-blue-600 leading-relaxed">
                       This slider uses pre-designed images. Any text or prices should be included directly in the image design.
                     </p>
                   </div>
                </div>
                <div className="space-y-10">
                  <div>
                    <label className={labelStyle}>Link to Category</label>
                    <select 
                      className={inputStyle + " h-20 text-xl"} 
                      value={editingBanner.targetCategoryId || ''} 
                      onChange={e => setEditingBanner({ ...editingBanner, targetCategoryId: e.target.value })}
                    >
                      <option value="">No Link (Visual Only)</option>
                      {config?.layout?.map(c => <option key={c.id} value={c.id}>{c.nameEn} / {c.nameAr}</option>)}
                    </select>
                    <p className="mt-4 text-[9px] font-bold text-slate-400 uppercase tracking-widest">When a customer clicks this banner, they will be scrolled to this category.</p>
                  </div>
                </div>
              </div>
              <button type="submit" className="w-full py-10 font-black uppercase text-2xl tracking-[0.4em] bg-slate-900 text-white rounded-[3rem] shadow-2xl hover:bg-red-600 transition-all flex items-center justify-center gap-8 active:scale-95"><Sparkles size={32} /> DEPLOY CAMPAIGN</button>
              </fieldset>
            </form>
          </div>
        )}

        {/* Professional Print Report (Hidden in UI, visible in Print) */}
        <div id="print-report-root" className="hidden print:block bg-white p-10 font-sans text-slate-900">
          {/* Smart Print Styles */}
          <style dangerouslySetInnerHTML={{ __html: `
            @media print {
              /* Hide all browser UI elements like headers/footers if possible */
              @page { size: A4; margin: 10mm; }
              
              /* Hide everything by default */
              body * { visibility: hidden; }
              
              /* Show ONLY the report and its contents */
              #print-report-root, #print-report-root * { 
                visibility: visible !important; 
              }
              
              /* Position the report at the very top of the printed page */
              #print-report-root {
                position: absolute !important;
                left: 0 !important;
                top: 0 !important;
                width: 100% !important;
                display: block !important;
                background: white !important;
              }

              /* Hide the main dashboard UI specifically */
              .no-print { display: none !important; }
            }
          `}} />

          {!statsReady ? <p>إحصائيات الفترة غير متاحة بعد. افتح قسم الطلبات وانتظر اكتمال التحميل ثم اطبع.</p> : <>
          {/* Report Header */}
          <div className="flex justify-between items-center border-b-4 border-slate-900 pb-6 mb-8">
            <div className="flex items-center gap-4">
               <div className="w-12 h-12 bg-slate-900 rounded-xl flex items-center justify-center text-white font-black">CH</div>
               <div>
                  <h1 className="text-3xl font-black tracking-tighter uppercase leading-none mb-1">CHICKY Analytics</h1>
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Official Restaurant Performance Report</p>
               </div>
            </div>
            <div className="text-right">
               <p className="text-[10px] font-black text-slate-400 uppercase mb-1">Report Generated</p>
               <p className="text-sm font-bold">{new Date().toLocaleString('ar-EG')}</p>
            </div>
          </div>

          <div className="mb-8">
             <div className="bg-slate-50 p-6 rounded-2xl border-l-8 border-red-600 mb-8">
                <h2 className="text-2xl font-black uppercase mb-1">
                  {filterType === 'day' ? `Daily Summary: ${selectedDate}` : filterType === 'month' ? `Monthly Analysis: ${selectedMonth}` : `Yearly Analysis: ${selectedYear}`}
                </h2>
                <p className="text-xs text-slate-500 font-medium italic">This report provides a detailed breakdown of sales and customer activity.</p>
             </div>

             {/* Key Metrics Grid */}
             <div className="grid grid-cols-4 gap-4 mb-8">
                <div className="border border-slate-200 p-4 rounded-xl bg-white">
                   <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1">Revenue</span>
                   <span className="text-2xl font-black text-slate-900">{stats.totalRevenue} <small className="text-[10px]">LE</small></span>
                </div>
                <div className="border border-slate-200 p-4 rounded-xl bg-white">
                   <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1">Orders</span>
                   <span className="text-2xl font-black text-slate-900">{stats.totalOrders}</span>
                </div>
                <div className="border border-slate-200 p-4 rounded-xl bg-white">
                   <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1">Top Area</span>
                   <span className="text-lg font-black text-red-600 truncate block">{stats.topArea ? stats.topArea[0] : 'N/A'}</span>
                </div>
                <div className="border border-slate-200 p-4 rounded-xl bg-white">
                   <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1">Best Seller</span>
                   <span className="text-lg font-black text-slate-900 truncate block">{stats.topItem ? stats.topItem[0] : 'N/A'}</span>
                </div>
             </div>

             {/* Detailed Analytics */}
             <div className="space-y-8">
                <section>
                   <h3 className="text-sm font-black uppercase bg-slate-900 text-white px-4 py-2 rounded-lg mb-4">Area Revenue Distribution</h3>
                   <table className="w-full text-left border-collapse">
                      <thead>
                         <tr className="border-b-2 border-slate-200">
                            <th className="py-2 text-[10px] font-black uppercase">Area</th>
                            <th className="py-2 text-[10px] font-black uppercase text-center">Orders</th>
                            <th className="py-2 text-[10px] font-black uppercase text-right">Revenue</th>
                         </tr>
                      </thead>
                      <tbody>
                         {Object.entries(stats.areaStats || {})?.map(([area, data]) => (
                            <tr key={area} className="border-b border-slate-100">
                               <td className="py-3 text-xs font-bold uppercase">{area}</td>
                               <td className="py-3 text-xs font-medium text-center">{data.count}</td>
                               <td className="py-3 text-xs font-black text-right">{data.revenue} LE</td>
                            </tr>
                         ))}
                      </tbody>
                   </table>
                </section>

                <section>
                   <h3 className="text-sm font-black uppercase bg-slate-100 text-slate-900 px-4 py-2 rounded-lg mb-4">Top Performing Products</h3>
                   <table className="w-full text-left border-collapse">
                      <thead>
                         <tr className="border-b-2 border-slate-200">
                            <th className="py-2 text-[10px] font-black uppercase">Product Name</th>
                            <th className="py-2 text-[10px] font-black uppercase text-right">Items Sold</th>
                         </tr>
                      </thead>
                      <tbody>
                         {Object.entries(stats.topItem ? { [stats.topItem[0]]: stats.topItem[1] } : {})?.map(([name, qty]) => (
                            <tr key={name} className="border-b border-slate-50">
                               <td className="py-3 text-xs font-bold uppercase">{name}</td>
                               <td className="py-3 text-xs font-black text-right">{qty} Units</td>
                            </tr>
                         ))}
                      </tbody>
                   </table>
                </section>
             </div>
          </div>

          {/* Footer Signature */}
          <div className="mt-12 pt-6 border-t border-slate-100 flex justify-between items-center italic">
             <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">Chicky Restaurant Management System • Confidential Report</p>
             <p className="text-[9px] font-bold text-slate-400">Page 1 of 1</p>
          </div>
          </>}
        </div>
      </div>
    </div>
    </>
  );
};

export default AdminDashboard;
