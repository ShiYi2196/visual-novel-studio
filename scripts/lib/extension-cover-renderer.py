from io import BytesIO

from PIL import Image, ImageColor, ImageDraw, ImageFont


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


