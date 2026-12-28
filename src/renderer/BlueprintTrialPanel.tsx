import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, LocateFixed, Play, RotateCcw } from 'lucide-react';
import { defaultBlueprintValue } from '../core/blueprint';
import { blueprintTrialEligibility, prepareBlueprintTrial } from '../core/blueprint-trial-contract';
import type { BlueprintTrialFailure, BlueprintTrialResponse } from '../core/blueprint-trial';
import type { BlueprintGraph, BlueprintValue, Project, VariableValue } from '../core/model';
import { parameterDisplayValue } from '../core/parameter-sets';
import { BlueprintParameterValue } from './BlueprintCallFields';
import { dataRowChoices } from './DataRowSelect';
import { TrialRoute, trialSeconds as seconds, trialValue as displayValue, type LocateTrialNode, type TrialReview } from './BlueprintTrialReplay';
import { ValueInput } from './components';
import { NumericEditContext } from './NumericEditContext';
import './blueprint-trial.css';

function TrialProblem({ project, graphId, failure, locateNode }: {
  project: Project; graphId: string; failure: BlueprintTrialFailure; locateNode: LocateTrialNode;
}) {
  const { location, readings } = failure;
  const owner = location && project.blueprints.find(item => item.id === location.graphId);
  const node = owner?.nodes.find(item => item.id === location?.nodeId);
  return <div className="blueprint-trial-problem">
    <div className="blueprint-trial-error" role="alert">{failure.problem}</div>
    {owner && node && <button type="button" className="text-button" onClick={() => locateNode(owner.id, node.id)}>
      <LocateFixed size={14} /><span>定位问题 · {owner.id !== graphId && `${owner.name} › `}{node.name}</span>
    </button>}
    {!!readings?.length && <div className="blueprint-trial-readings" role="group" aria-label="出错时读到的连线值">
      <span>出错时读到的连线值</span>
      {readings.map((reading, index) => <span key={index}>{reading.name} = {displayValue(reading.value)}{reading.truncated && '…（已截断）'}</span>)}
    </div>}
  </div>;
}

export function BlueprintTrialPanel({ project, graph, startOpen = false, locateNode, review, setReview }: {
  project: Project; graph: BlueprintGraph; startOpen?: boolean; locateNode: LocateTrialNode; review?: TrialReview; setReview: (review?: TrialReview) => void;
}) {
  const [open, setOpen] = useState(startOpen || !!review);
  const [hint, setHint] = useState(startOpen ? graph.description : undefined);
  const eligibility = useMemo(() => open ? blueprintTrialEligibility(project, graph.id) : undefined, [open, project, graph.id]);
  const defaults = useMemo(() => Object.fromEntries(graph.exposedInputs.map(pin => [pin.id, pin.defaultValue ?? defaultBlueprintValue(pin.dataType)])), [graph.exposedInputs]);
  const [inputs, setInputs] = useState<Record<string, BlueprintValue>>(review?.inputs ?? defaults);
  const [startingValues, setStartingValues] = useState<Record<string, VariableValue>>(review?.startingValues ?? {});
  const variables = eligibility && eligibility.problem === undefined ? eligibility.variables : [];
  const changedCount = variables.filter(variable => Object.hasOwn(startingValues, variable.id) && startingValues[variable.id] !== variable.initial).length;
  const [response, setResponse] = useState<BlueprintTrialResponse | undefined>(review?.response);
  const result = response && 'result' in response ? response.result : undefined;
  const failure = response && 'problem' in response ? response : undefined;
  const steps = result?.steps ?? failure?.steps;
  const [pending, setPending] = useState(false);
  const [routeOpen, setRouteOpen] = useState(!!review);
  const worker = useRef<Worker | undefined>(undefined);
  const revision = useRef(project);
  const section = useRef<HTMLElement>(null);
  const feedback = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (open) section.current?.scrollIntoView({ block: 'start', inline: 'nearest' });
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !response) return;
    const target = routeOpen && (!failure || review) ? feedback.current?.querySelector('.blueprint-trial-steps') : feedback.current;
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [open, response, routeOpen, failure, review?.index]);

  useLayoutEffect(() => {
    if (revision.current !== project) {
      revision.current = project;
      setHint(undefined);
      setStartingValues({}); setInputs(defaults);
      setPending(false); setResponse(undefined); setRouteOpen(false);
    }
    return () => { worker.current?.terminate(); worker.current = undefined; };
  }, [project, defaults]);

  const resetRun = () => {
    worker.current?.terminate(); worker.current = undefined;
    setReview(undefined);
    setPending(false); setResponse(undefined); setRouteOpen(false);
  };
  const run = () => {
    resetRun();
    try {
      const request = prepareBlueprintTrial(project, graph.id, inputs, startingValues);
      const instance = new Worker(new URL('../core/blueprint-trial.worker.ts', import.meta.url), { type: 'module' });
      worker.current = instance;
      setPending(true);
      const finish = (response: BlueprintTrialResponse) => {
        if (worker.current !== instance) return;
        worker.current = undefined; instance.terminate(); setPending(false);
        setResponse(response);
        setRouteOpen('problem' in response && !!response.steps?.length);
      };
      instance.onmessage = (event: MessageEvent<BlueprintTrialResponse>) => finish(event.data);
      instance.onerror = event => finish({ problem: event.message || '无法启动试算，请重试。' });
      instance.onmessageerror = () => finish({ problem: '无法读取试算结果，请重试。' });
      instance.postMessage(request);
    } catch (error) {
      resetRun(); setResponse({ problem: error instanceof Error ? error.message : String(error) });
    }
  };
  return <section ref={section} className="blueprint-trial">
    <button type="button" className="text-button" aria-expanded={open} onClick={() => { if (open) { setReview(undefined); setHint(undefined); } setOpen(value => !value); }}>
      {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}试算蓝图
    </button>
    {open && <div className="blueprint-trial-body" role="region" aria-label="蓝图试算">
      {eligibility?.problem !== undefined ? <TrialProblem project={project} graphId={graph.id} failure={eligibility} locateNode={locateNode} /> : <>
        {hint && <p>{hint}</p>}
        <p className="blueprint-note">自动跳过等待。试算不会修改作品或存档。</p>
        <NumericEditContext.Provider value={undefined}>
          {graph.exposedInputs.map(pin => <div key={pin.id} className="blueprint-trial-input">
            <span>{pin.name}{pin.required ? ' · 必填' : ''}</span>
            <BlueprintParameterValue project={project} graph={graph} pin={pin} label={`试算参数 · ${pin.name}`} value={inputs[pin.id] ?? defaults[pin.id]}
              onChange={value => { resetRun(); setInputs(current => ({ ...current, [pin.id]: value })); }} />
          </div>)}
          {!!variables.length && <details className="blueprint-trial-start">
            <summary>变量起始值 · {changedCount ? `已调整 ${changedCount} 项` : `${variables.length} 项`}</summary>
            <div className="blueprint-trial-fields">
              {variables.map(variable => {
                const label = `${variable.persistent ? '本机参数' : '作品参数'} · ${variable.name}`;
                const value = Object.hasOwn(startingValues, variable.id) ? startingValues[variable.id] : variable.initial;
                return <div key={variable.id} className="blueprint-trial-input">
                  <span>{label}</span>
                  <ValueInput project={project} variable={variable} label={`试算起始值 · ${label}`} value={value}
                    onChange={next => { resetRun(); setStartingValues(current => ({ ...current, [variable.id]: next })); }} />
                </div>;
              })}
            </div>
          </details>}
        </NumericEditContext.Provider>
        <div className="blueprint-trial-actions">
          {pending ? <button type="button" className="small-button" onClick={resetRun}>停止试算</button>
            : <button type="button" className="small-button primary" onClick={run}><Play size={13} />运行一次</button>}
          {(graph.exposedInputs.length > 0 || variables.length > 0) && <button type="button" className="icon-button" title="恢复初始值" aria-label="恢复初始值"
            onClick={() => { resetRun(); setInputs(defaults); setStartingValues({}); }}><RotateCcw size={14} /></button>}
        </div>
      </>}
      {response && <div ref={feedback} className="blueprint-trial-result">
        {failure && <TrialProblem project={project} graphId={graph.id} failure={failure} locateNode={locateNode} />}
        {result && <div className="blueprint-trial-values" role="status" aria-label="试算结果">
          {graph.exposedOutputs.length ? graph.exposedOutputs.map(pin => <div key={pin.id} className="blueprint-trial-output">
            <span>{pin.name}{!result.writtenOutputs.includes(pin.id) && (result.outputs[pin.id] === undefined ? ' · 未写入' : ' · 沿用默认值')}</span>
            <output aria-label={`试算结果 · ${pin.name}`}>{displayValue(result.outputs[pin.id])}</output>
          </div>) : <span>已运行完成，没有公开输出。</span>}
          {result.steps.some(step => step.waitSeconds !== undefined) && <span>累计跳过等待 · {seconds(result.waitSeconds)}</span>}
          {result.tableWrites && <div className="blueprint-trial-writes"><span>数据表改动 · 仅本次试算</span>
            {result.tableWrites.map(({ tableId, rowId, columnId, value }) => {
              const table = project.dataTables?.find(item => item.id === tableId);
              const column = table?.structure.columns.find(item => item.id === columnId);
              const index = table?.rows.findIndex(item => item.id === rowId) ?? -1;
              const target = column?.targetTableId && project.dataTables?.find(item => item.id === column.targetTableId);
              const text = target ? (value ? dataRowChoices(target).get(String(value)) : '无引用')
                : column?.enumeration?.options.find(item => item.id === value)?.name ?? displayValue(value);
              return <output key={[tableId, rowId, columnId].join('/')} title={rowId}>{table?.name} · 第 {index + 1} 行 · {column?.name} → {text}</output>;
            })}
          </div>}
          {result.writes.length > 0 && <div className="blueprint-trial-writes"><span>变量改动 · 仅本次试算</span>
            {result.writes.map(write => {
              const variable = project.variables.find(item => item.id === write.variableId);
              const format = (value: VariableValue) => variable?.type === 'asset' ? parameterDisplayValue(project, variable, value) : displayValue(value);
              return <output key={write.variableId}>{variable?.name} · {format(write.initial)} → {format(write.value)}</output>;
            })}
          </div>}
        </div>}
        {!!steps?.length && <button type="button" className="text-button" aria-expanded={routeOpen} onClick={() => { if (routeOpen) setReview(undefined); setRouteOpen(value => !value); }}>
          {routeOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}执行路线 · {steps.length} 步
        </button>}
        {routeOpen && !!steps?.length && <TrialRoute project={project} graphId={graph.id} steps={steps} locateNode={locateNode}
          inputs={inputs} startingValues={startingValues} response={response} review={review} setReview={setReview} />}
      </div>}
    </div>}
  </section>;
}
