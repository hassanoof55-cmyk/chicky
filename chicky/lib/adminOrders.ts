import { mapStoredOrder } from './orderDetails.ts';
import type { StoredOrder } from '../types';

export interface AdminOrderStats {
  allCount?: number;
  allValue?: number;
  pendingCount?: number;
  pendingValue?: number;
  cancelledCount?: number;
  cancelledValue?: number;
  products?: [string, number][];
  totalOrders: number;
  totalRevenue: number;
  areaStats: Record<string, { count: number; revenue: number }>;
  topArea?: [string, { count: number; revenue: number }];
  topItem?: [string, number];
}
export const ORDER_PAGE_SIZE = 25;
export const EMPTY_ORDER_STATS: AdminOrderStats = { totalOrders: 0, totalRevenue: 0, areaStats: {} };
const ORDER_COLUMNS = 'id,customer_name,phone,address,area,location,items,total_price,status,created_at,order_details,payment_method';
const EXPORT_COLUMNS = 'id,created_at,customer_name,phone,area,total_price,status,items';
export type OrderRange = { from: string; until: string };
export interface OrderFilters {
  search: string;
  status: '' | StoredOrder['status'];
  area: string;
  from: string;
  until: string;
}
export const EMPTY_ORDER_FILTERS: OrderFilters = { search: '', status: '', area: '', from: '', until: '' };

// Keep user text out of PostgREST's filter grammar (commas, wildcards and operators).
export function orderSearchText(value: string): string {
  return value.normalize('NFKC').replace(/[٠-٩۰-۹]/g, c => String(c.charCodeAt(0) - (c <= '٩' ? 1632 : 1776)))
    .replace(/[^\p{L}\p{N}\s+\-]/gu, ' ').trim().replace(/\s+/g, ' ').slice(0, 100);
}

const cairoCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function cairoDate(now = new Date()): string {
  const parts = Object.fromEntries(cairoCalendar.formatToParts(now).map(p => [p.type, p.value]));
  return [parts.year, parts.month, parts.day].join('-');
}

// Find the first instant of the local date, even when DST skips midnight.
function startInCairo(calendarDay: Date): string {
  const target = calendarDay.toISOString().slice(0, 10);
  let low = calendarDay.getTime() - 86400000;
  let high = calendarDay.getTime();
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    if (cairoDate(new Date(mid)) < target) low = mid + 1;
    else high = mid;
  }
  return new Date(low).toISOString();
}

export function cairoDateBoundary(value: string, nextDay = false): string {
  const range = orderDateRange('day', value);
  return nextDay ? range.until : range.from;
}

export function orderDateRange(kind: 'day' | 'month' | 'year', value: string): OrderRange {
  const pattern = kind === 'day' ? /^\d{4}-\d{2}-\d{2}$/ : kind === 'month' ? /^\d{4}-\d{2}$/ : kind === 'year' ? /^\d{4}$/ : null;
  if (!pattern?.test(value)) throw new Error('Invalid reporting period');
  const date = kind === 'year' ? `${value}-01-01` : kind === 'month' ? `${value}-01` : value;
  const start = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(start.getTime()) || start.toISOString().slice(0, 10) !== date) throw new Error('Invalid reporting period');
  const end = new Date(start);
  if (kind === 'day') end.setUTCDate(end.getUTCDate() + 1);
  else if (kind === 'month') end.setUTCMonth(end.getUTCMonth() + 1);
  else end.setUTCFullYear(end.getUTCFullYear() + 1);
  return { from: startInCairo(start), until: startInCairo(end) };
}

export async function fetchOrdersPage(client: any, page: number, signal?: AbortSignal, filters: OrderFilters = EMPTY_ORDER_FILTERS): Promise<{ orders: StoredOrder[]; total: number }> {
  if (!Number.isSafeInteger(page) || page < 0) throw new Error('Invalid page');
  if (filters.status && !['pending', 'completed', 'cancelled'].includes(filters.status)) throw new Error('Invalid status');
  if (filters.from && filters.until && filters.from > filters.until) throw new Error('Invalid date range');
  let query = client.from('orders').select(ORDER_COLUMNS, { count: 'exact' });
  const search = orderSearchText(filters.search);
  const area = orderSearchText(filters.area);
  if (filters.search.trim() && !search) throw new Error('Enter a name, phone or order number');
  if (filters.area.trim() && !area) throw new Error('Enter an area name');
  if (search) {
    const idSearch = search.replace(/^CH-/i, '') || search;
    query = query.or(`id.ilike.%${idSearch}%,customer_name.ilike.%${search}%,phone.ilike.%${search}%`);
  }
  if (filters.status) query = query.eq('status', filters.status);
  if (area) query = query.ilike('area', `%${area}%`);
  if (filters.from) query = query.gte('created_at', cairoDateBoundary(filters.from));
  if (filters.until) query = query.lt('created_at', cairoDateBoundary(filters.until, true));
  query = query
    .order('created_at', { ascending: false }).order('id', { ascending: false })
    .range(page * ORDER_PAGE_SIZE, (page + 1) * ORDER_PAGE_SIZE - 1);
  if (signal) query = query.abortSignal(signal);
  const { data, count, error } = await query;
  if (error || !Array.isArray(data) || !Number.isSafeInteger(count) || count < 0) throw new Error('Orders unavailable');
  return { orders: data.map(mapStoredOrder), total: count };
}

export async function fetchOrderStats(client: any, range: OrderRange, signal?: AbortSignal): Promise<AdminOrderStats> {
  let query = client.rpc('get_chicky_order_stats', { p_from: range.from, p_until: range.until });
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query;
  if (error || !data || !Number.isSafeInteger(data.totalOrders) || data.totalOrders < 0 ||
      !Number.isFinite(data.totalRevenue) || !data.areaStats || typeof data.areaStats !== 'object') throw new Error('Statistics unavailable');
  const { areaOrder, ...stats } = data;
  if (Array.isArray(areaOrder)) stats.areaStats = Object.fromEntries(areaOrder.map(name => [name, data.areaStats[name]]));
  return { ...stats, topArea: data.topArea ?? undefined, topItem: data.topItem ?? undefined };
}

export function csvCell(value: unknown): string {
  let text = String(value ?? '');
  if (typeof value !== 'number' && (/^\s*[=+\-@]/u.test(text) || /^[\t\r\n]/u.test(text))) text = "'" + text;
  return `"${text.replace(/"/g, '""')}"`;
}

export async function exportOrdersCsv(client: any, range: OrderRange, signal?: AbortSignal): Promise<string> {
  const lines = [['Order ID', 'Date', 'Customer', 'Phone', 'Area', 'Total Price', 'Status', 'Items'].map(csvCell).join(',')];
  let beforeAt: string | null = null, beforeId: string | null = null;
  for (;;) {
    signal?.throwIfAborted();
    let query = client.rpc('export_chicky_orders_page', {
      p_from: range.from, p_until: range.until, p_before_at: beforeAt, p_before_id: beforeId, p_limit: 250,
    }).select(EXPORT_COLUMNS);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    signal?.throwIfAborted();
    if (error || !Array.isArray(data) || data.length > 250) throw new Error('Export unavailable');
    for (const row of data) {
      const status = row.status === 'pending' ? 'بانتظار التأكيد' : row.status === 'completed' ? 'مؤكد' : 'ملغي';
      const items = Array.isArray(row.items) ? row.items.map((item: any) => `${item?.name ?? ''} (x${item?.quantity ?? ''})`).join(' | ') : '';
      lines.push([String(row.id).slice(-6), new Date(row.created_at).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo' }), row.customer_name,
        row.phone, row.area || 'N/A', row.total_price, status, items].map(csvCell).join(','));
    }
    if (data.length < 250) break;
    const last = data[data.length - 1];
    if (typeof last.id !== 'string' || typeof last.created_at !== 'string' ||
        (last.id === beforeId && last.created_at === beforeAt)) throw new Error('Invalid export cursor');
    beforeId = last.id; beforeAt = last.created_at;
  }
  return '\uFEFF' + lines.join('\r\n');
}
