"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.xmlNumber = xmlNumber;
exports.buildTaxInvoiceBulk = buildTaxInvoiceBulk;
const escapeXml = (v) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const el = (tag, value, indent) => (value === '' ? `${indent}<${tag}/>` : `${indent}<${tag}>${escapeXml(value)}</${tag}>`);
function xmlNumber(value) {
    return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;
}
function buildTaxInvoiceBulk(sellerTin, invoices) {
    const t = '\t';
    const out = [
        '<?xml version="1.0" encoding="utf-8" ?>',
        '<TaxInvoiceBulk xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="TaxInvoice.xsd">',
        el('TIN', sellerTin, t),
        `${t}<ListOfTaxInvoice>`,
    ];
    for (const inv of invoices) {
        const i = t.repeat(3);
        out.push(`${t}${t}<TaxInvoice>`, el('TaxInvoiceDate', inv.date, i), el('TaxInvoiceOpt', 'Normal', i), el('TrxCode', inv.trxCode, i), el('AddInfo', '', i), el('CustomDoc', '', i), el('CustomDocMonthYear', '', i), el('RefDesc', inv.refDesc, i), el('FacilityStamp', '', i), el('SellerIDTKU', inv.sellerIdtku, i), el('BuyerTin', inv.buyerTin, i), el('BuyerDocument', inv.buyerDocument, i), el('BuyerCountry', inv.buyerCountry, i), el('BuyerDocumentNumber', inv.buyerDocumentNumber, i), el('BuyerName', inv.buyerName, i), el('BuyerAdress', inv.buyerAddress, i), el('BuyerEmail', inv.buyerEmail, i), el('BuyerIDTKU', inv.buyerIdtku, i), `${i}<ListOfGoodService>`);
        const g = t.repeat(5);
        for (const l of inv.lines) {
            out.push(`${t.repeat(4)}<GoodService>`, el('Opt', l.opt, g), el('Code', l.code, g), el('Name', l.name, g), el('Unit', l.unit, g), el('Price', xmlNumber(l.price), g), el('Qty', xmlNumber(l.qty), g), el('TotalDiscount', xmlNumber(l.totalDiscount), g), el('TaxBase', xmlNumber(l.taxBase), g), el('OtherTaxBase', xmlNumber(l.otherTaxBase), g), el('VATRate', xmlNumber(l.vatRate), g), el('VAT', xmlNumber(l.vat), g), el('STLGRate', '0', g), el('STLG', '0', g), `${t.repeat(4)}</GoodService>`);
        }
        out.push(`${i}</ListOfGoodService>`, `${t}${t}</TaxInvoice>`);
    }
    out.push(`${t}</ListOfTaxInvoice>`, '</TaxInvoiceBulk>', '');
    return out.join('\n');
}
//# sourceMappingURL=coretax-xml.js.map