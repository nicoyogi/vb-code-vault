"""Write the prepared values into the supplied, empty OOXML template."""
import io
import math
import re
import xml.etree.ElementTree as ET
from pathlib import PurePosixPath
from zipfile import ZipFile, ZIP_DEFLATED

from xlsx_reader import NS, S, read_workbook

R = '{' + NS['r'] + '}'
REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
CT = 'http://schemas.openxmlformats.org/package/2006/content-types'
XML = '{http://www.w3.org/XML/1998/namespace}'
ET.register_namespace('', NS['s'])
ET.register_namespace('r', NS['r'])


def column_name(number):
    text = ''
    while number:
        number, digit = divmod(number - 1, 26)
        text = chr(65 + digit) + text
    return text


def excel_text(value):
    value = re.sub(r'_x[0-9a-fA-F]{4}_', lambda m: '_x005F_' + m[0][1:], str(value))
    return ''.join(f'_x{ord(c):04X}_' if (ord(c) < 32 and c not in '\t\n') or ord(c) in (0xFFFE, 0xFFFF) else c for c in value)


def set_value(cell, value, formula=None):
    if formula:
        ET.SubElement(cell, S + 'f').text = formula.lstrip('=')
    if value is None:
        return
    if isinstance(value, bool):
        cell.set('t', 'b')
        ET.SubElement(cell, S + 'v').text = '1' if value else '0'
    elif isinstance(value, (int, float)):
        if not math.isfinite(value):
            raise ValueError('Nilai angka tidak valid ditemukan pada hasil Excel.')
        ET.SubElement(cell, S + 'v').text = repr(value)
    elif formula:
        cell.set('t', 'str')
        ET.SubElement(cell, S + 'v').text = excel_text(value)
    else:
        cell.set('t', 'inlineStr')
        text = ET.SubElement(ET.SubElement(cell, S + 'is'), S + 't')
        text.set(XML + 'space', 'preserve')
        text.text = excel_text(value)


def sheet_xml(template, data):
    root = ET.fromstring(template)
    body = root.find(S + 'sheetData')
    old_rows = {int(row.get('r')): row for row in body}
    old_styles = {cell.get('r'): cell.get('s') for row in body for cell in row}
    body.clear()
    width = len(data['headers'])
    height = len(data['rows']) + 1
    if width > 16384 or height > 1048576:
        raise ValueError('Data melebihi batas Excel.')
    formulas = {item['column']: item['template'] for item in data.get('formula_columns', [])}
    for number, values in enumerate([data['headers']] + data['rows'], 1):
        model = old_rows.get(number, old_rows.get(2))
        attrs = dict(model.attrib) if model is not None else {}
        attrs.update(r=str(number), spans=f'1:{width}')
        row = ET.SubElement(body, S + 'row', attrs)
        for column in range(1, width + 1):
            address = column_name(column) + str(number)
            style = old_styles.get(address, old_styles.get(column_name(column) + ('1' if number == 1 else '2')))
            attrs = {'r': address}
            if style is not None:
                attrs['s'] = style
            cell = ET.SubElement(row, S + 'c', attrs)
            formula = formulas.get(column, '').replace('{row}', str(number)) if number > 1 else None
            set_value(cell, values[column - 1] if column <= len(values) else None, formula)
    dimension = root.find(S + 'dimension')
    if dimension is not None:
        dimension.set('ref', f'A1:{column_name(width)}{height}')
    autofilter = root.find(S + 'autoFilter')
    if autofilter is not None:
        autofilter.set('ref', f'A1:{column_name(width)}{height}')
    for view in root.findall('./' + S + 'sheetViews/' + S + 'sheetView'):
        view.attrib.pop('tabSelected', None)
    return ET.tostring(root, encoding='utf-8', xml_declaration=True)


def write_workbook(result, template_path):
    if not result['ok']:
        raise ValueError('Data masih memiliki kesalahan.')
    output = io.BytesIO()
    with ZipFile(template_path) as template, ZipFile(output, 'w', ZIP_DEFLATED) as archive:
        workbook = ET.fromstring(template.read('xl/workbook.xml'))
        relationships = ET.fromstring(template.read('xl/_rels/workbook.xml.rels'))
        types = ET.fromstring(template.read('[Content_Types].xml'))
        links = {r.get('Id'): r.get('Target') for r in relationships}
        sheets = workbook.find(S + 'sheets')
        originals = {}
        for sheet in sheets:
            target = links[sheet.get(R + 'id')]
            part = target.lstrip('/') if target.startswith('/') else str(PurePosixPath('xl') / target)
            originals[sheet.get('name')] = template.read(part)
        sheets.clear()
        for relation in list(relationships):
            if relation.get('Type', '').endswith(('/worksheet', '/calcChain')):
                relationships.remove(relation)
        for item in list(types):
            if item.get('PartName', '').startswith('/xl/worksheets/') or item.get('PartName') == '/xl/calcChain.xml':
                types.remove(item)
        properties = workbook.find(S + 'workbookPr')
        if properties is not None:
            properties.set('date1904', '1' if result.get('date1904') else '0')
        calculation = workbook.find(S + 'calcPr')
        if calculation is None:
            calculation = ET.SubElement(workbook, S + 'calcPr')
        calculation.attrib.update(calcMode='auto', fullCalcOnLoad='1', forceFullCalc='1')
        for view in workbook.findall('./' + S + 'bookViews/' + S + 'workbookView'):
            view.set('activeTab', '0')
            view.set('firstSheet', '0')
        for index, data in enumerate(result['sheets'], 1):
            part = f'xl/worksheets/sheet{index}.xml'
            rid = f'rIdUshio{index}'
            ET.SubElement(sheets, S + 'sheet', {'name': data['name'], 'sheetId': str(index), R + 'id': rid})
            ET.SubElement(relationships, '{' + REL + '}Relationship', {
                'Id': rid, 'Type': NS['r'] + '/worksheet', 'Target': f'worksheets/sheet{index}.xml'})
            ET.SubElement(types, '{' + CT + '}Override', {
                'PartName': '/' + part, 'ContentType': 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'})
            model = originals.get(data['name'], originals['315'])
            archive.writestr(part, sheet_xml(model, data))
        replaced = {'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', '[Content_Types].xml', 'xl/calcChain.xml'}
        for item in template.infolist():
            if item.filename not in replaced and not item.filename.startswith('xl/worksheets/'):
                archive.writestr(item, template.read(item))
        for name, root in [('xl/workbook.xml', workbook), ('xl/_rels/workbook.xml.rels', relationships), ('[Content_Types].xml', types)]:
            archive.writestr(name, ET.tostring(root, encoding='utf-8', xml_declaration=True))
    return output.getvalue()


def verify_workbook(path, result):
    actual = read_workbook(path)
    expected_sheets = [s for s in result['sheets'] if s['headers']]
    if actual['date1904'] != result.get('date1904', False) or len(actual['sheets']) != len(expected_sheets):
        raise ValueError('Verifikasi struktur hasil Excel gagal.')
    for got, expected in zip(actual['sheets'], expected_sheets):
        rows = expected['rows']
        width = len(expected['headers'])
        padded = [row[:width] + [None] * max(0, width - len(row)) for row in rows]
        if got['name'] != expected['name'] or got['headers'] != expected['headers'] or got['rows'] != padded:
            raise ValueError('Verifikasi nilai hasil Excel gagal: ' + expected['name'])
    with ZipFile(path) as archive:
        for index, data in enumerate(expected_sheets, 1):
            root = ET.fromstring(archive.read(f'xl/worksheets/sheet{index}.xml'))
            cells = {c.get('r'): c for c in root.iter(S + 'c')}
            for item in data.get('formula_columns', []):
                for row in range(2, len(data['rows']) + 2):
                    formula = cells[column_name(item['column']) + str(row)].find(S + 'f')
                    if formula is None or formula.text != item['template'].replace('{row}', str(row)).lstrip('='):
                        raise ValueError('Verifikasi formula Excel gagal: ' + data['name'])
