import type { Project } from '../core/model';
import { canonicalRuntimeManifest, runtimeExtensionCodeDirectory } from '../core/runtime-extension-schema';
import { pythonBlockLiteral, pythonLiteral } from './literals';

export function createRuntimeExtensionRuntime(project: Project): string {
  if (!project.runtimeExtensions?.length) return '';
  const entries = Object.fromEntries(project.runtimeExtensions.flatMap(manifest => manifest.entries.map(entry => [`${manifest.id}/${entry.id}`, { name: `${manifest.name} · ${entry.name}`, inputs: entry.inputs, outputs: entry.outputs }])));
  const manifests = '{\n' + project.runtimeExtensions.map(manifest => '        ' + pythonLiteral(manifest.id) + ': (\n' + (canonicalRuntimeManifest(manifest).match(/.{1,3000}/gsu) ?? []).map(chunk => '            ' + pythonLiteral(chunk)).join('\n') + '\n        ),').join('\n') + '\n    }';
  return `init -1500 python:
    import os as _vnsx_os
    import sys as _vnsx_sys
    import math as _vnsx_math
    import hashlib as _vnsx_hashlib
    _vnsx_root = _vnsx_os.path.join(config.gamedir, ${pythonLiteral(runtimeExtensionCodeDirectory)})
    _vnsx_manifests = ${manifests}
    _vnsx_packages = {key: _vnsx_os.path.join(_vnsx_root, _vnsx_hashlib.sha256(value.encode("utf-8")).hexdigest()) for key, value in _vnsx_manifests.items()}
    for _vnsx_package in _vnsx_packages.values():
        _vnsx_python = _vnsx_os.path.join(_vnsx_package, "python-packages")
        if _vnsx_os.path.isdir(_vnsx_python) and _vnsx_python not in _vnsx_sys.path:
            _vnsx_sys.path.insert(0, _vnsx_python)
    vn_native_entries = ${pythonBlockLiteral(entries, 1)}
    def vn_native_package_path(package_id, relative=""):
        root = _vnsx_packages[package_id]
        if not isinstance(relative, str) or "\\\\" in relative or ":" in relative or "\\x00" in relative or relative.startswith("/") or any(part in (".", "..") for part in relative.split("/")):
            raise Exception("高级代码资源需要包内相对路径。")
        return _vnsx_os.path.join(root, *relative.split("/")) if relative else root
    def vn_native_values(key, direction, values):
        definition = vn_native_entries[key]
        if not isinstance(values, dict):
            raise Exception(definition["name"] + " 必须返回按输出参数命名的字典。")
        wanted = definition[direction]
        if set(values) != set(pin["id"] for pin in wanted):
            raise Exception(definition["name"] + " 的输入或输出字段与声明不一致。")
        result = {}
        for pin in wanted:
            value = values[pin["id"]]
            expected = pin["type"]
            valid = (isinstance(value, (int, float)) and not isinstance(value, bool) and _vnsx_math.isfinite(value)) if expected == "number" else isinstance(value, bool) if expected == "boolean" else isinstance(value, str) and len(value) <= 32768
            if not valid:
                raise Exception(definition["name"] + " 的参数 " + pin["name"] + " 类型不符或超出范围。")
            result[pin["id"]] = value
        return result
`;
}
