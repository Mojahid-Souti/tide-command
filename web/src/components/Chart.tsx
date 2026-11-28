import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { LineChart, BarChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, MarkLineComponent, MarkAreaComponent, DataZoomComponent, LegendComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { Reading } from '../api';
import type { Lang } from '../i18n';
import { fmtDateTime, fmtTime, fmtDate } from '../format';
import { accentRgba, getAccent } from '../theme';

echarts.use([LineChart, BarChart, GridComponent, TooltipComponent, MarkLineComponent, MarkAreaComponent, DataZoomComponent, LegendComponent, CanvasRenderer]);

export function Chart({ option, className = 'chart' }: { option: any; className?: string }) {
  const el = useRef<HTMLDivElement>(null);
  const inst = useRef<echarts.ECharts | null>(null);
  useEffect(() => {
    inst.current = echarts.init(el.current!, null, { renderer: 'canvas' });
    const ro = new ResizeObserver(() => inst.current?.resize());
    ro.observe(el.current!);
    return () => { ro.disconnect(); inst.current?.dispose(); };
  }, []);
  useEffect(() => { inst.current?.setOption(option, true); }, [option]);
  return <div ref={el} className={className} />;
}

/** [ms, value] pairs with explicit nulls where data is missing, so lines break at gaps. */
export function seriesData(rows: Reading[], key: keyof Reading, step: number) {
  const out: [number, number | null][] = [];
  let prev: number | null = null;
  for (const r of rows) {
    if (prev != null && r.ts - prev > step * 1.6) out.push([(prev + step) * 1000, null]);
    out.push([r.ts * 1000, (r[key] as number) ?? null]);
    prev = r.ts;
  }
  return out;
}

const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

export type LineSpec = {
  name: string; data: [number, number | null][]; color: string; area?: boolean; yAxisIndex?: number; unit?: string;
};

export function lineOption(opts: {
  series: LineSpec[]; tz: string; lang: Lang; spanSec: number; min?: number; max?: number;
  thresholds?: { value: number; label: string; color: string }[]; zoom?: boolean; compact?: boolean; legend?: boolean;
  yAxes?: { name?: string; min?: number | 'dataMin'; max?: number | 'dataMax' }[];
}) {
  const { tz, lang, spanSec, compact } = opts;
  const rtl = lang === 'ar';
  const text3 = css('--text-3') || '#6d746e';
  const fontSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 14;
  const axisFont = Math.round(fontSize * 0.72);
  const label = (v: number) => {
    const s = v / 1000;
    if (spanSec <= 2 * 86400) return fmtTime(s, tz, lang);
    return fmtDate(s, tz, lang);
  };
  const accent = getAccent();
  const yAxes = opts.yAxes || [{ min: opts.min ?? 'dataMin', max: opts.max ?? 'dataMax' }];
  return {
    animation: false,
    backgroundColor: 'transparent',
    textStyle: { fontFamily: getComputedStyle(document.body).fontFamily },
    grid: { left: compact ? 8 : 12, right: compact ? 8 : 14, top: opts.legend ? 34 : compact ? 12 : 18, bottom: opts.zoom ? 46 : compact ? 4 : 8, containLabel: true },
    legend: opts.legend ? { top: 0, right: rtl ? undefined : 0, left: rtl ? 0 : undefined, textStyle: { color: '#a3aaa3', fontSize: axisFont }, icon: 'roundRect', itemWidth: 10, itemHeight: 4 } : undefined,
    tooltip: {
      trigger: 'axis',
      backgroundColor: 'rgba(16,19,18,0.92)',
      borderColor: 'rgba(255,255,255,0.12)',
      textStyle: { color: '#eef1ec', fontSize: axisFont + 1 },
      extraCssText: 'backdrop-filter: blur(12px); border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,0.4);',
      axisPointer: { type: 'line', lineStyle: { color: accentRgba(0.6), width: 1 } },
      formatter: (ps: any[]) => {
        if (!ps.length) return '';
        const head = `<div style="color:#a3aaa3;margin-bottom:4px">${fmtDateTime(ps[0].value[0] / 1000, tz, lang)}</div>`;
        return head + ps.map((p) => {
          const spec = opts.series[p.seriesIndex];
          const v = p.value[1];
          return `<div style="display:flex;gap:10px;justify-content:space-between"><span>${p.marker}${p.seriesName}</span><b style="font-weight:500">${v == null ? '—' : v}${spec?.unit ? ' ' + spec.unit : ''}</b></div>`;
        }).join('');
      },
    },
    xAxis: {
      type: 'time', inverse: rtl,
      axisLine: { lineStyle: { color: 'rgba(255,255,255,0.1)' } },
      axisTick: { show: false },
      splitLine: { show: !compact, lineStyle: { color: 'rgba(255,255,255,0.05)' } },
      axisLabel: { color: text3, fontSize: axisFont, formatter: label, hideOverlap: true },
    },
    yAxis: yAxes.map((y, i) => ({
      type: 'value', scale: true, min: y.min, max: y.max, name: y.name, position: (i === 0) !== rtl ? 'left' : 'right',
      nameTextStyle: { color: text3, fontSize: axisFont },
      axisLabel: { color: text3, fontSize: axisFont },
      splitLine: { show: i === 0, lineStyle: { color: 'rgba(255,255,255,0.05)', type: 'dashed' } },
    })),
    dataZoom: opts.zoom ? [
      { type: 'inside' },
      { type: 'slider', height: 18, bottom: 8, borderColor: 'transparent', backgroundColor: 'rgba(255,255,255,0.03)',
        fillerColor: accentRgba(0.12), handleStyle: { color: accent, borderColor: accent },
        moveHandleStyle: { color: accentRgba(0.35) }, emphasis: { moveHandleStyle: { color: accentRgba(0.6) } },
        selectedDataBackground: { lineStyle: { color: accentRgba(0.6) }, areaStyle: { color: accentRgba(0.12) } },
        dataBackground: { lineStyle: { color: 'rgba(255,255,255,0.2)' }, areaStyle: { color: 'rgba(255,255,255,0.05)' } },
        textStyle: { color: text3, fontSize: axisFont - 1 }, labelFormatter: (v: number) => fmtDateTime(v / 1000, tz, lang) },
    ] : undefined,
    series: opts.series.map((s, i) => ({
      name: s.name, type: 'line', data: s.data, yAxisIndex: s.yAxisIndex || 0,
      showSymbol: false, connectNulls: false, smooth: 0.25, sampling: 'lttb',
      lineStyle: { color: s.color, width: compact ? 1.6 : 2 },
      itemStyle: { color: s.color },
      areaStyle: s.area ? {
        color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
          { offset: 0, color: s.color + '55' }, { offset: 1, color: s.color + '00' },
        ]),
      } : undefined,
      markLine: i === 0 && opts.thresholds?.length ? {
        silent: true, symbol: 'none',
        data: opts.thresholds.map((th) => ({
          yAxis: th.value,
          lineStyle: { color: th.color, type: 'dashed', width: 1.2 },
          label: { formatter: th.label, color: th.color, fontSize: axisFont - 1, position: rtl ? 'insideStartTop' : 'insideEndTop' },
        })),
      } : undefined,
    })),
  };
}
