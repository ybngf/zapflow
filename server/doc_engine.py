#!/usr/bin/env python3
"""
ZapFlow OS — Motor Python de Documentos (Propostas, Contratos e Avisos).
Lê diretamente do SQLite do CRM (contatos, dossiê, mensagens, pedidos, reuniões,
produtos, configurações e modelos) e renderiza a folha A4 preenchida + texto WhatsApp.
Também extrai modelos .docx usando zipfile + ElementTree (stdlib puro).
"""

import base64
import datetime
import html
import io
import json
import re
import sqlite3
import sys
import xml.etree.ElementTree as ET
import zipfile

DEFAULT_MARGINS = {
    "superior": 2.8,
    "inferior": 2.2,
    "esquerda": 2.4,
    "direita": 2.2,
    "cabecalhoTopo": 1.0,
    "rodapeBase": 1.0,
}

W_NS = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}


def format_brl(value: float) -> str:
    try:
        v = float(value or 0)
    except (TypeError, ValueError):
        v = 0.0
    s = f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"R$ {s}"


def text_to_html(text: str) -> str:
    blocks = re.split(r"\n\s*\n", str(text or "").strip())
    out = []
    for blk in blocks:
        lines = [ln.strip() for ln in blk.split("\n") if ln.strip()]
        if not lines:
            continue
        if all(ln.startswith("•") or ln.startswith("- ") for ln in lines):
            items = "".join(
                f"<li>{html.escape(re.sub(r'^[•-]\\s*', '', ln))}</li>" for ln in lines
            )
            out.append(f'<ul style="margin:6px 0 10px 18px;">{items}</ul>')
        else:
            joined = "<br/>".join(html.escape(ln) for ln in lines)
            out.append(f'<p style="margin:0 0 10px;">{joined}</p>')
    return "\n".join(out)


def html_to_plain(raw_html: str) -> str:
    s = str(raw_html or "")
    s = re.sub(r"<br\s*/?>", "\n", s, flags=re.I)
    s = re.sub(r"</(p|div|li|h1|h2|h3|h4|tr)>", "\n", s, flags=re.I)
    s = re.sub(r"<li[^>]*>", "• ", s, flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    s = html.unescape(s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def word_xml_to_html(xml_bytes: bytes) -> str:
    if not xml_bytes:
        return ""
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError:
        return ""

    out = []
    body = root.find("w:body", W_NS)
    children = list(body) if body is not None else list(root)

    for elem in children:
        tag = elem.tag.split("}")[-1]
        if tag == "p":
            p_html = _paragraph_to_html(elem)
            if p_html:
                out.append(p_html)
        elif tag == "tbl":
            rows_html = []
            for tr in elem.findall("w:tr", W_NS):
                cells_html = []
                for tc in tr.findall("w:tc", W_NS):
                    cell_parts = [
                        _paragraph_to_html(p, inline=True)
                        for p in tc.findall("w:p", W_NS)
                    ]
                    cell_txt = "<br/>".join(c for c in cell_parts if c)
                    cells_html.append(
                        f'<td style="border:1px solid #cbd5e1;padding:6px 8px;">{cell_txt}</td>'
                    )
                if cells_html:
                    rows_html.append(f"<tr>{''.join(cells_html)}</tr>")
            if rows_html:
                out.append(
                    f'<table style="width:100%;border-collapse:collapse;margin:10px 0;">{"".join(rows_html)}</table>'
                )
    return "\n".join(out)


def _paragraph_to_html(p_elem: ET.Element, inline: bool = False) -> str:
    p_style = p_elem.find("w:pPr/w:pStyle", W_NS)
    style_val = p_style.attrib.get(f"{{{W_NS['w']}}}val", "") if p_style is not None else ""
    is_heading = bool(re.match(r"^(Heading|Title|T[ií]tulo)", style_val, re.I))

    parts = []
    for r in p_elem.findall(".//w:r", W_NS):
        txt = "".join(t.text or "" for t in r.findall("w:t", W_NS))
        if not txt:
            continue
        rpr = r.find("w:rPr", W_NS)
        bold = False
        italic = False
        if rpr is not None:
            b = rpr.find("w:b", W_NS)
            if b is not None and b.attrib.get(f"{{{W_NS['w']}}}val") != "0":
                bold = True
            i = rpr.find("w:i", W_NS)
            if i is not None and i.attrib.get(f"{{{W_NS['w']}}}val") != "0":
                italic = True
        chunk = html.escape(txt)
        if bold:
            chunk = f"<strong>{chunk}</strong>"
        if italic:
            chunk = f"<em>{chunk}</em>"
        parts.append(chunk)

    joined = "".join(parts).strip()
    if not joined:
        return ""
    if inline:
        return joined
    if is_heading:
        return f'<h3 style="margin:12px 0 6px;font-size:13pt;color:#0f172a;">{joined}</h3>'
    return f'<p style="margin:0 0 9px;">{joined}</p>'


LIMITE_XML_DOCX = 20 * 1024 * 1024


def ler_xml_do_zip(zf: zipfile.ZipFile, nome: str) -> bytes:
    """Lê um XML do .docx com limite: zip-bomba (20 MB que viram 2 GB) e DOCTYPE/ENTITY ficam de fora."""
    if zf.getinfo(nome).file_size > LIMITE_XML_DOCX:
        raise ValueError("Arquivo .docx grande demais.")
    with zf.open(nome) as f:
        dados = f.read(LIMITE_XML_DOCX + 1)
    if len(dados) > LIMITE_XML_DOCX:
        raise ValueError("Arquivo .docx grande demais.")
    if b"<!DOCTYPE" in dados or b"<!ENTITY" in dados:
        raise ValueError("Arquivo .docx com conteúdo não suportado.")
    return dados


def handle_import_docx(payload: dict) -> dict:
    raw = base64.b64decode(payload.get("content_base64") or "")
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        names = set(zf.namelist())
        doc_xml = ler_xml_do_zip(zf, "word/document.xml") if "word/document.xml" in names else b""
        hdr_name = next((n for n in ("word/header1.xml", "word/header2.xml") if n in names), None)
        ftr_name = next((n for n in ("word/footer1.xml", "word/footer2.xml") if n in names), None)
        body_html = word_xml_to_html(doc_xml)
        if not body_html.strip():
            raise ValueError("Não foi possível extrair texto do arquivo .docx.")
        return {
            "ok": True,
            "header_html": word_xml_to_html(ler_xml_do_zip(zf, hdr_name)) if hdr_name else "",
            "body_html": body_html,
            "footer_html": word_xml_to_html(ler_xml_do_zip(zf, ftr_name)) if ftr_name else "",
        }


def get_setting(conn: sqlite3.Connection, key: str, default):
    row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    if not row:
        return default
    try:
        return json.loads(row[0])
    except Exception:
        return default


def handle_generate(payload: dict) -> dict:
    db_path = payload["db_path"]
    contact_id = str(payload.get("contact_id") or "")
    doc_type = str(payload.get("doc_type") or "proposta")
    if doc_type not in ("proposta", "contrato", "aviso"):
        doc_type = "proposta"

    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    try:
        contact = conn.execute("SELECT * FROM contacts WHERE id = ?", (contact_id,)).fetchone()
        if not contact:
            raise ValueError("Cliente não encontrado no banco do CRM.")

        product_id = payload.get("product_id") or contact["recommended_product_id"]
        product = (
            conn.execute("SELECT * FROM products WHERE id = ?", (str(product_id),)).fetchone()
            if product_id
            else None
        )

        template_id = payload.get("template_id")
        if template_id:
            template = conn.execute(
                "SELECT * FROM document_templates WHERE id = ?", (str(template_id),)
            ).fetchone()
        else:
            template = conn.execute(
                "SELECT * FROM document_templates WHERE doc_type = ? ORDER BY is_default DESC, updated_at DESC LIMIT 1",
                (doc_type,),
            ).fetchone()

        messages = conn.execute(
            "SELECT sender, agent_name, body, created_at FROM messages WHERE contact_id = ? ORDER BY created_at DESC LIMIT 15",
            (contact_id,),
        ).fetchall()
        messages = list(reversed(messages))

        orders = conn.execute(
            "SELECT item_name, quantity, total_amount, op_stage, created_at FROM orders WHERE contact_id = ? ORDER BY created_at DESC LIMIT 10",
            (contact_id,),
        ).fetchall()

        meetings = conn.execute(
            "SELECT title, scheduled_at, meet_url, status FROM meetings WHERE contact_id = ? ORDER BY scheduled_at DESC LIMIT 5",
            (contact_id,),
        ).fetchall()

        prev_docs = conn.execute(
            "SELECT id, doc_type, title, amount, status FROM proposals WHERE contact_id = ? ORDER BY created_at DESC LIMIT 5",
            (contact_id,),
        ).fetchall()

        sys_cfg = get_setting(
            conn,
            "system_config",
            {
                "systemName": "ZapFlow OS",
                "operatorName": "Equipe Comercial",
                "operatorEmail": "operacao@zapflow.local",
                "proposalValidityDays": 7,
            },
        )
        pix_cfg = get_setting(conn, "pix_config", {"key": ""})
    finally:
        conn.close()

    dossier = {}
    try:
        dossier = json.loads(contact["dossier_json"] or "{}")
    except Exception:
        dossier = {}

    raw_amount = payload.get("amount")
    if raw_amount is not None and raw_amount != "":
        amount = float(raw_amount)
    elif doc_type == "aviso":
        amount = 0.0
    else:
        amount = float((product["price"] if product else None) or contact["deal_value"] or 0.0)

    now = datetime.datetime.now()
    valid_days = int(sys_cfg.get("proposalValidityDays") or 7)
    valid_until = now + datetime.timedelta(days=valid_days)
    doc_code = str(payload.get("doc_code") or "DOC").upper()[:12]

    default_titles = {
        "proposta": f"Proposta · {product['name']}" if product else f"Proposta Comercial · {contact['name']}",
        "contrato": f"Contrato · {product['name']}" if product else f"Contrato de Prestação de Serviços · {contact['name']}",
        "aviso": f"Comunicado · {contact['name']}",
    }
    title = str(payload.get("title") or default_titles[doc_type]).strip()[:200]
    instructions = str(payload.get("instructions") or "").strip()

    # Build grounded scope from ALL CRM data (or use AI text if provided)
    ai_scope_text = str(payload.get("ai_scope_text") or "").strip()
    if not ai_scope_text:
        bullets = []
        if product:
            desc = product["description"] or product["pitch"] or ""
            bullets.append(f"• {product['name']} ({format_brl(product['price'])}){': ' + desc if desc else ''}")
        if dossier.get("pain"):
            bullets.append(f"• Dor identificada no CRM: {dossier['pain']}")
        if dossier.get("summary"):
            bullets.append(f"• Contexto do cliente: {dossier['summary']}")
        if dossier.get("nextStep"):
            bullets.append(f"• Próximo passo combinado: {dossier['nextStep']}")
        if orders:
            ord_sum = ", ".join(f"{o['item_name']} ({format_brl(o['total_amount'])})" for o in orders[:3])
            bullets.append(f"• Histórico de pedidos no CRM: {ord_sum}")
        if meetings:
            mtg_sum = ", ".join(f"{m['title']} ({m['scheduled_at'][:10]})" for m in meetings[:2])
            bullets.append(f"• Reuniões registradas: {mtg_sum}")
        if instructions:
            bullets.append(f"• Diretriz definida: {instructions}")
        client_msgs = [m for m in messages if m["sender"] == "client"]
        if client_msgs:
            bullets.append(f"• Última mensagem do cliente: \"{str(client_msgs[-1]['body'])[:160]}\"")
        if not bullets:
            bullets.append(
                "• Execução integral dos serviços acordados conforme escopo comercial."
                if doc_type == "contrato"
                else "• Atualização importante sobre o seu atendimento em nossa operação."
                if doc_type == "aviso"
                else "• Implantação completa sob medida com suporte direto no WhatsApp."
            )
        ai_scope_text = "\n".join(bullets)

    orders_summary = (
        "; ".join(f"{o['item_name']} ({format_brl(o['total_amount'])})" for o in orders)
        if orders
        else "Nenhum pedido anterior registrado"
    )
    meetings_summary = (
        "; ".join(f"{m['title']} em {m['scheduled_at'][:10]}" for m in meetings)
        if meetings
        else "Nenhuma reunião agendada"
    )

    tokens = {
        "{{cliente.nome}}": html.escape(str(contact["name"])),
        "{{cliente.telefone}}": html.escape(str(contact["phone"] or "Não informado")),
        "{{cliente.etapa}}": html.escape(str(contact["stage"] or "proposta")),
        "{{cliente.nicho}}": html.escape(str(contact["niche"] or "geral")),
        "{{cliente.dor}}": html.escape(str(dossier.get("pain") or dossier.get("summary") or "Atendimento sob medida conforme necessidade do cliente.")),
        "{{cliente.resumo}}": html.escape(str(dossier.get("summary") or "Cliente acompanhado no CRM ZapFlow.")),
        "{{cliente.pedidos}}": html.escape(orders_summary),
        "{{cliente.reunioes}}": html.escape(meetings_summary),
        "{{produto.nome}}": html.escape(str(product["name"] if product else "Sob medida")),
        "{{produto.preco}}": html.escape(format_brl(product["price"] if product else amount)),
        "{{proposta.titulo}}": html.escape(title),
        "{{proposta.valor}}": html.escape(format_brl(amount)),
        "{{proposta.data}}": now.strftime("%d/%m/%Y"),
        "{{proposta.validade}}": valid_until.strftime("%d/%m/%Y"),
        "{{proposta.codigo}}": html.escape(doc_code),
        "{{empresa.nome}}": html.escape(str(sys_cfg.get("systemName") or "ZapFlow OS")),
        "{{operador.nome}}": html.escape(str(sys_cfg.get("operatorName") or "Equipe Comercial")),
        "{{operador.email}}": html.escape(str(sys_cfg.get("operatorEmail") or "")),
        "{{pix.chave}}": html.escape(str(pix_cfg.get("key") or "Consultar chave Pix no atendimento")),
        "{{ia.escopo}}": text_to_html(ai_scope_text),
    }

    def fill(tpl_html: str) -> str:
        res = str(tpl_html or "")
        for k, v in tokens.items():
            res = res.replace(k, v)
        return res

    raw_header = template["header_html"] if template else ""
    raw_body = template["body_html"] if template else text_to_html(ai_scope_text)
    raw_footer = template["footer_html"] if template else ""
    margins = DEFAULT_MARGINS.copy()
    if template and template["margins_json"]:
        try:
            margins.update(json.loads(template["margins_json"]))
        except Exception:
            pass

    filled_header = fill(raw_header)
    filled_body = fill(raw_body)
    filled_footer = fill(raw_footer)
    plain_content = html_to_plain(filled_body) or ai_scope_text

    return {
        "ok": True,
        "engine": "python3",
        "title": title,
        "amount": amount,
        "product_id": product["id"] if product else None,
        "template_id": template["id"] if template else None,
        "template_name": template["name"] if template else None,
        "content_md": plain_content,
        "a4": {
            "cabecalho": filled_header,
            "corpo": filled_body,
            "rodape": filled_footer,
            "margens": margins,
            "theme": (
                template["theme"]
                if template and "theme" in template.keys() and template["theme"]
                else "executivo"
            ),
        },
        "crm_stats": {
            "messages": len(messages),
            "orders": len(orders),
            "meetings": len(meetings),
            "previous_docs": len(prev_docs),
            "has_dossier": bool(dossier),
        },
    }


def main():
    try:
        payload = json.loads(sys.stdin.read() or "{}")
        action = payload.get("action")
        if action == "import_docx":
            result = handle_import_docx(payload)
        elif action == "generate":
            result = handle_generate(payload)
        else:
            raise ValueError(f"Ação desconhecida: {action}")
        sys.stdout.write(json.dumps(result, ensure_ascii=False))
    except Exception as exc:
        sys.stdout.write(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        sys.exit(1)


if __name__ == "__main__":
    main()
