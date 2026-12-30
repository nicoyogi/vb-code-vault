"""Read values from XLSX/XLSM using OOXML, without running code or external links."""
from pathlib import Path, PurePosixPath
from zipfile import ZipFile
import xml.etree.ElementTree as ET
import re

NS={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    'r':'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
S='{'+NS['s']+'}'

def decode_excel_text(text):
    # One pass preserves escaped literal strings such as _x005F_x001A_.
    decoded=re.sub(r'_x([0-9A-Fa-f]{4})_',lambda m:chr(int(m.group(1),16)),text)
    return decoded.encode('utf-16-le',errors='surrogatepass').decode('utf-16-le',errors='replace')

def column_number(address):
    column=''.join(c for c in address if c.isalpha());result=0
    for char in column:result=result*26+ord(char.upper())-64
    if not 1<=result<=250:raise ValueError('Sheet memiliki lebih dari 250 kolom.')
    return result

def read_workbook(filename):
    path=Path(filename)
    with ZipFile(path) as archive:
        if sum(info.file_size for info in archive.infolist())>500*1024*1024:
            raise ValueError('Isi Excel yang diekstrak melebihi 500 MB.')
        shared=[]
        if 'xl/sharedStrings.xml' in archive.namelist():
            strings=ET.fromstring(archive.read('xl/sharedStrings.xml'))
            shared=[decode_excel_text(''.join(node.text or '' for node in si.iter(S+'t'))) for si in strings]
        workbook=ET.fromstring(archive.read('xl/workbook.xml'))
        properties=workbook.find(S+'workbookPr')
        date1904=properties is not None and properties.get('date1904','0') in ('1','true')
        relationships=ET.fromstring(archive.read('xl/_rels/workbook.xml.rels'))
        links={rel.get('Id'):rel.get('Target') for rel in relationships if rel.get('TargetMode')!='External'}
        result=[]
        for sheet in workbook.find(S+'sheets'):
            target=links.get(sheet.get('{'+NS['r']+'}id'))
            if not target:raise ValueError('Relasi sheet tidak ditemukan.')
            part=target.lstrip('/') if target.startswith('/') else str(PurePosixPath('xl')/target)
            xml=ET.fromstring(archive.read(part))
            sparse={};last_column=0;last_row=0;cell_count=0
            for row in xml.findall('./'+S+'sheetData/'+S+'row'):
                number=int(row.get('r','0'))
                if not 1<=number<=250000:raise ValueError('Batas 250.000 baris per sheet terlampaui.')
                cells={}
                for cell in row.findall(S+'c'):
                    cell_count+=1
                    if cell_count>2000000:raise ValueError('Batas dua juta sel per sheet terlampaui.')
                    column=column_number(cell.get('r','A1'))
                    kind=cell.get('t','n');value=cell.find(S+'v');formula=cell.find(S+'f')
                    if kind=='inlineStr':
                        inline=cell.find(S+'is');parsed=decode_excel_text(''.join(n.text or '' for n in inline.iter(S+'t'))) if inline is not None else ''
                    elif value is None or value.text is None:
                        parsed={'excelError':'Formula tanpa nilai tersimpan'} if formula is not None else None
                    elif kind=='s':parsed=shared[int(value.text)]
                    elif kind=='b':parsed=value.text=='1'
                    elif kind=='e':parsed={'excelError':value.text}
                    elif kind in ('str','d'):parsed=decode_excel_text(value.text)
                    else:
                        parsed=float(value.text)
                        if parsed.is_integer():parsed=int(parsed)
                    if parsed is not None:
                        cells[column]=parsed
                        if parsed!='':
                            last_column=max(last_column,column);last_row=max(last_row,number)
                if cells:sparse[number]=cells
            if not last_row:continue
            dense=[[sparse.get(row,{}).get(col) for col in range(1,last_column+1)] for row in range(1,last_row+1)]
            result.append({'name':sheet.get('name'),'headers':dense[0],'rows':dense[1:],
                           'firstDataRow':2,'formats':['General']*last_column})
        return {'file':str(path),'date1904':date1904,'sheets':result}
