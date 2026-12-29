import { parameterAssetKinds, variableAssetKind, type ParameterAssetKind, type Variable } from '../core/model';
import { parameterKindNames, parameterTypeNames, scalarParameterTypes, type ParameterKind } from '../core/parameter-sets';
import { Field } from './components';

export type ParameterTypeChoice = ParameterKind | 'asset';

export function ParameterAssetKindField({ value, onChange }: { value: ParameterAssetKind; onChange?: (kind: ParameterAssetKind) => void }) {
  return <Field label="素材种类">
    {onChange ? <select aria-label="素材种类" value={value} onChange={event => onChange(event.target.value as ParameterAssetKind)}>
      {parameterAssetKinds.map(kind => <option key={kind} value={kind}>{parameterKindNames[kind]}</option>)}
    </select> : <output aria-label="素材种类">{parameterKindNames[value]}</output>}
  </Field>;
}

export function ParameterTypeFields({ variable, label = '参数类型', onChange }: {
  variable: Variable; label?: string; onChange?: (type: ParameterTypeChoice) => void;
}) {
  const assetKind = variableAssetKind(variable);
  return <>
    <Field label={label}>
      {onChange ? <select aria-label={label} value={variable.type} onChange={event => onChange(event.target.value as Variable['type'])}>
        {scalarParameterTypes.map(type => <option key={type} value={type}>{parameterTypeNames[type]}</option>)}
        <option value="asset">{parameterTypeNames.asset}</option>
      </select> : <output aria-label={label}>{parameterTypeNames[variable.type]}</output>}
    </Field>
    {assetKind && <ParameterAssetKindField value={assetKind} onChange={onChange} />}
  </>;
}
