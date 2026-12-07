import json
import os
import runpy
from pathlib import Path


def create_cover():
    scripts = Path(__file__).resolve().parent
    package = scripts.parent / 'resources' / 'extensions' / 'studio.tide-archive'
    project = json.loads((package / 'project.vns.json').read_text(encoding='utf-8'))
    preset = project['gamePresets'][0]
    page = next(item for item in project['ui']['customPages'] if item['id'] == preset['pageId'])
    project['ui'] = {**project['ui'], 'components': page['components']}
    render = runpy.run_path(str(scripts / 'lib' / 'extension-cover-renderer.py'))['draw_cover']
    spec = (None, None, 'custom', '潮痕档案', '双点调查 / 现场取证', '#A4DCC7', {})
    font = Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts' / 'msyh.ttc'
    output = package / 'preview' / 'cover.png'
    output.parent.mkdir(exist_ok=True)
    output.write_bytes(render(project, spec, str(font)))


if __name__ == '__main__':
    create_cover()
