import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, LocateFixed } from 'lucide-react';
import type { BlueprintTrialCall, BlueprintTrialReading, BlueprintTrialResponse, BlueprintTrialStep } from '../core/blueprint-trial';
import type { BlueprintGraph, BlueprintValue, Project, VariableValue } from '../core/model';

export interface TrialReview {
  project: Project;
  graphId: string;
  inputs: Record<string, BlueprintValue>;
  startingValues: Record<string, VariableValue>;
  response: BlueprintTrialResponse;
  index: number;
  linkId?: string;
}

export type LocateTrialNode = (graphId: string, nodeId: string, linkId?: string) => void;
type ChangeReview = (review?: TrialReview) => void;
const pageSize = 50;

export function trialValue(value?: BlueprintValue) {
  if (value === undefined) return '未产生';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'string') return value || '（空文字）';
  return JSON.stringify(value);
}

export const trialSeconds = (value: number) => `${Number(value.toPrecision(12))} 秒`;
export const trialReadingValue = (reading: Pick<BlueprintTrialReading, 'value' | 'truncated'>) => trialValue(reading.value) + (reading.truncated ? '…（已截断）' : '');

function stepLabel(step: BlueprintTrialStep) {
  if (step.stopped) return `${step.name} · 在此停止`;
  if (step.assignment) return `${step.assignment.name} ← ${trialValue(step.assignment.value)}`;
  if (step.waitSeconds !== undefined) return `${step.name} · ${trialSeconds(step.waitSeconds)}`;
  return step.pinName ? `${step.name} · ${step.pinName}` : step.name;
}

function reviewStep(review: TrialReview) {
  const { response, index } = review;
  return ('result' in response ? response.result.steps : response.steps)?.[index];
}

export function useTrialReview(project: Project, graphId?: string) {
  const [saved, setReview] = useState<TrialReview>();
  const step = saved && reviewStep(saved);
  const review = saved?.project === project && (saved.graphId === graphId || step?.graphId === graphId) ? saved : undefined;
  useLayoutEffect(() => { if (saved && !review) setReview(undefined); }, [saved, review]);
  const readings = useMemo(() => {
    if (!review || step?.graphId !== graphId || !step?.readings) return;
    return new Map(step.readings.filter(reading => !review.linkId || reading.linkId === review.linkId).map(reading => [reading.linkId, reading]));
  }, [review, step, graphId]);
  return { review, setReview, readings };
}

function wireValues(graph: BlueprintGraph, step: BlueprintTrialStep) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const links = new Map(graph.links.map(link => [link.id, link]));
  return (step.readings ?? []).flatMap(reading => {
    const link = links.get(reading.linkId);
    if (!link) return [];
    const source = nodes.get(link.fromNodeId), target = nodes.get(link.toNodeId);
    const output = source?.pins.find(pin => pin.id === link.fromPinId);
    const input = target?.pins.find(pin => pin.id === link.toPinId);
    if (!source || !target || !output || !input) return [];
    return [{ link, source: source.name, target: `${target.name} · ${input.name}`, output: output.name, value: trialReadingValue(reading) }];
  });
}

function TrialCallDetails({ project, call }: { project: Project; call: BlueprintTrialCall }) {
  const target = project.blueprints.find(graph => graph.id === call.graphId);
  if (!target) return null;
  return <div className="blueprint-trial-call" role="group" aria-label={`调用详情 · ${target.name}`}>
    <strong>调用「{target.name}」</strong>
    {target.exposedInputs.map(pin => <div key={pin.id}>
      <span>传入 · {pin.name}</span><output>{Object.hasOwn(call.inputs, pin.id) ? trialReadingValue(call.inputs[pin.id]) : '未传入'}</output>
    </div>)}
    {!call.outputs ? <span className="blueprint-trial-error">本次调用未返回</span>
      : !target.exposedOutputs.length ? <span>调用完成，没有公开输出</span>
      : target.exposedOutputs.map(pin => {
        const result = call.outputs && Object.hasOwn(call.outputs, pin.id) ? call.outputs[pin.id] : undefined;
        return <div key={pin.id}>
          <span>返回 · {pin.name}{result && !call.writtenOutputs.includes(pin.id) && ' · 沿用默认值'}</span>
          <output>{result ? trialReadingValue(result) : '未写入'}</output>
        </div>;
      })}
  </div>;
}

export function TrialStepValues({ review, setReview, locateNode }: {
  review: TrialReview; setReview: ChangeReview; locateNode: LocateTrialNode;
}) {
  const step = reviewStep(review);
  const graph = review.project.blueprints.find(item => item.id === step?.graphId);
  const values = useMemo(() => graph && step ? wireValues(graph, step) : [], [graph, step]);
  const bounds = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (bounds.current) bounds.current.scrollTop = 0;
  }, [step]);
  if (!step || !graph) return null;
  const name = (graph.id !== review.graphId ? `${graph.name} › ` : '') + stepLabel(step);
  return <div className="blueprint-trial-inspect" role="group" aria-label="本步连线值">
    <button type="button" className="text-button" aria-label={`定位第 ${review.index + 1} 步 · ${name}`}
      onClick={() => { setReview({ ...review, linkId: undefined }); locateNode(graph.id, step.nodeId); }}>
      <LocateFixed size={14} /><span>第 {review.index + 1} 步 · {name}</span>
    </button>
    {step.call && <TrialCallDetails key={review.index} project={review.project} call={step.call} />}
    {values.length ? <div className="blueprint-trial-wires" ref={bounds}>
      {values.map(({ link, source, output, target, value }, index) => {
        const route = `${source} · ${output} → ${target}`;
        return <button type="button" key={index} title={`${route}\n${value}`} aria-label={`定位来源 · ${route} = ${value}`}
          aria-pressed={review.linkId === link.id} data-trial-link={link.id}
          onClick={() => { setReview({ ...review, linkId: link.id }); locateNode(graph.id, link.fromNodeId, link.id); }}>
          <span>{source}</span><span>{value}</span><small>→ {target}</small>
        </button>;
      })}
    </div> : !step.call && <span>这一步没有读取数据线。</span>}
  </div>;
}

export function TrialRoute({ project, graphId, inputs, startingValues, response, steps, review, setReview, locateNode }: {
  project: Project; graphId: string; inputs: TrialReview['inputs']; startingValues: TrialReview['startingValues'];
  response: BlueprintTrialResponse; steps: BlueprintTrialStep[]; review?: TrialReview; setReview: ChangeReview; locateNode: LocateTrialNode;
}) {
  const pages = Math.ceil(steps.length / pageSize), showEnd = 'problem' in response;
  const selected = review?.index;
  const [page, setPage] = useState(selected !== undefined ? Math.floor(selected / pageSize) : showEnd ? pages - 1 : 0);
  const list = useRef<HTMLOListElement>(null);
  const offset = page * pageSize;
  const choose = (index: number, openChild = false) => {
    const step = steps[index];
    if (!step) return;
    setPage(Math.floor(index / pageSize));
    setReview({ project, graphId, inputs, startingValues, response, index });
    if (openChild || step.graphId === graphId) locateNode(step.graphId, step.nodeId);
  };
  useLayoutEffect(() => {
    const route = list.current;
    if (!route) return;
    if (selected === undefined) {
      if (showEnd && page === pages - 1) route.scrollTop = route.scrollHeight;
      return;
    }
    const item = route.children[selected - offset];
    if (!item) return;
    const row = item.getBoundingClientRect(), box = route.getBoundingClientRect();
    if (row.top < box.top) route.scrollTop += row.top - box.top;
    else if (row.bottom > box.bottom) route.scrollTop += row.bottom - box.bottom;
  }, [selected, offset, showEnd, page, pages]);
  return <div className="blueprint-trial-steps">
    <div className="blueprint-trial-actions blueprint-trial-controls">
      <button type="button" className="text-button" disabled={selected === 0 || selected === undefined && !offset} onClick={() => choose((selected ?? offset) - 1)}><ChevronLeft size={14} />上一步</button>
      <span aria-live="polite">{selected === undefined ? '选择步骤' : `${selected + 1} / ${steps.length}`}</span>
      <button type="button" className="text-button" disabled={selected === steps.length - 1} onClick={() => choose(selected === undefined ? offset : selected + 1)}>下一步<ChevronRight size={14} /></button>
    </div>
    {pages > 1 && <div className="blueprint-trial-actions blueprint-trial-controls">
      <button type="button" className="text-button" disabled={!page} onClick={() => { setReview(undefined); setPage(page - 1); }}>上一页</button>
      <span>第 {page + 1} / {pages} 页</span>
      <button type="button" className="text-button" disabled={page + 1 === pages} onClick={() => { setReview(undefined); setPage(page + 1); }}>下一页</button>
    </div>}
    <ol ref={list} key={page} start={offset + 1} className="blueprint-trial-route" aria-label="试算执行路线">
      {steps.slice(offset, offset + pageSize).map((step, index) => {
        const owner = step.graphId !== graphId && project.blueprints.find(graph => graph.id === step.graphId);
        const label = (owner ? `${owner.name} › ` : '') + stepLabel(step);
        return <li key={index} className={step.stopped ? 'blueprint-trial-error' : undefined}><button type="button" title={label} aria-current={selected === offset + index ? 'step' : undefined}
          aria-label={`定位步骤 · ${label}`} onClick={() => choose(offset + index, true)}>{label}</button></li>;
      })}
    </ol>
    {review && <TrialStepValues review={review} setReview={setReview} locateNode={locateNode} />}
  </div>;
}
