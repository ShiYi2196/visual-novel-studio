import argparse
import hashlib
import json
import os
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageColor, ImageDraw, ImageFont


COVER = 'preview/cover.png'
PACKAGES = {
    'studio.martial-growth': ('1.1.1', '1.1.2', 'say', '松风手札', '日程与检定 / 结算示意', '#D3B276', {
        'martial_card_day_part_2': '2', 'martial_card_courage_part_2': '6', 'martial_card_skill_part_2': '4',
        'martial_trial_caption': '通过：山门考验', 'martial_trial_total': '14',
        'wayfarer_say_speaker': '松风驿', 'wayfarer_say_dialogue': '山门考验已经结算。右上角显示本次结果。',
    }),
}


def draw_cover(project, package, font_file):
    _, _, page, title, caption, accent, example = package
    canvas = Image.new('RGB', (1280, 720), '#121619')
    draw = ImageDraw.Draw(canvas)
    x_start, y_start, width, height = 112, 90, 1056, 594
    scale = width / project['width']
    parts = {part['id']: part for part in project['ui']['components'] if part['page'] == page}

    def font(size):
        return ImageFont.truetype(font_file, max(1, round(size)))

    def bounds(part):
        owner_id = part.get('objectId') or part.get('parentId')
        origin_x, origin_y, basis_w, basis_h = bounds(parts[owner_id]) if owner_id else (x_start, y_start, width, height)
        return (origin_x + basis_w * part['x'], origin_y + basis_h * part['y'],
                basis_w * part['width'], basis_h * part['height'])

    def visible(part):
        rule = part.get('visibleWhen')
        if rule and rule.get('variableId') != 'martial_settled':
            return False
        owner_id = part.get('objectId') or part.get('parentId')
        return not owner_id or visible(parts[owner_id])

    draw.line((112, 29, 158, 29), fill=accent, width=3)
    draw.text((112, 56), title, fill='#F2F0EA', font=font(26), anchor='lm')
    draw.text((1168, 56), caption, fill=accent, font=font(21), anchor='rm')
    draw.rectangle((110, 88, 1169, 685), fill=accent)
    page_background = project['ui'].get('pages', {}).get(page, {}).get('background', project['ui']['background'])
    draw.rectangle((112, 90, 1167, 683), fill=page_background)

    for part in parts.values():
        if part.get('objectRoot') or not visible(part):
            continue
        xpos, ypos, part_w, part_h = bounds(part)
        style = part.get('style') or {}
        if part['kind'] == 'panel' and part_w >= 1 and part_h >= 1:
            background = style.get('background')
            if background:
                rgba = ImageColor.getcolor(background, 'RGBA')
                if rgba[3] == 255:
                    border = style.get('borderColor') if style.get('borderWidth') else None
                    draw.rounded_rectangle((xpos, ypos, xpos + part_w - 1, ypos + part_h - 1),
                                           radius=style.get('radius', 0) * scale, fill=rgba[:3], outline=border)
        if part['kind'] == 'text':
            text = example.get(part['id'], part['text'])
            aligned = style.get('align', 'left')
            offset = {'left': 0, 'center': .5, 'right': 1}[aligned]
            draw.text((xpos + part_w * offset, ypos + part_h / 2), text,
                      fill=style.get('textColor', '#F2F0EA'), font=font(style.get('fontSize', 24) * scale),
                      anchor={'left': 'lm', 'center': 'mm', 'right': 'rm'}[aligned])

    draw.text((1168, 703), '界面示意 · 显示示例数据', fill='#A6ABB0', font=font(13), anchor='rm')
    output = BytesIO()
    canvas.save(output, format='PNG', optimize=True)
    return output.getvalue()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def create_edition(root, package_id, package, font_file):
    previous, version, *_ = package
    source = root / package_id
    target = root / f'{package_id}-{version}'
    project = (source / 'project.vns.json').read_bytes()
    manifest = json.loads((source / 'extension.vns.json').read_text(encoding='utf-8'))
    if (manifest['id'], manifest['version'], manifest['project'], manifest['files']) != (package_id, previous, digest(project), []):
        raise ValueError(f'封面所用随附版本已变化：{source}')
    png = draw_cover(json.loads(project), package, font_file)
    manifest.update(version=version, files=[{'path': COVER, 'sha256': digest(png)}])
    files = {
        'project.vns.json': project,
        COVER: png,
    }
    readme = next(item for item in source.iterdir() if item.name.lower() in ('readme.txt', 'readme.md'))
    files[readme.name] = readme.read_bytes() + '\n本版本仅新增叙事工坊绘制的目录封面；显示示例数据，不属于作品素材。\n'.encode('utf-8')
    files['extension.vns.json'] = (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
    if target.exists():
        if target.is_dir() and not target.is_symlink() and all((target / file).is_file() and (target / file).read_bytes() == data for file, data in files.items()):
            return
        raise FileExistsError(f'已存在不同内容的同版本目录，请勿覆盖：{target}')
    target.mkdir()
    (target / 'preview').mkdir()
    for file, data in files.items():
        with (target / file).open('xb') as handle:
            handle.write(data)
    print(f'{manifest["id"]}@{version} {manifest["files"][0]["sha256"]}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='生成随附扩展的封面补丁版本，保留原包及工程字节。')
    parser.add_argument('--font', default=str(Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts' / 'msyh.ttc'))
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1] / 'resources' / 'extensions'
    for key, specification in PACKAGES.items():
        create_edition(root, key, specification, args.font)
