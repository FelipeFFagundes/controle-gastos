import React, { useState } from 'react';
import { Card, Typography, Box, ButtonBase, IconButton, Tooltip } from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import { expenseValue, formatBRL, formatDayHeader } from '../format';
import { formatMonthTitle } from '../months';

const sumCents = (items) => items.reduce((sum, t) => sum + Math.round(expenseValue(t) * 100), 0);

// Lançamentos do mês agrupados por "cobrar de", da pessoa que mais deve para a que menos deve.
function groupCharges(transactions) {
  const byPerson = new Map();
  for (const t of transactions) {
    if (!t.chargeTo || t.type === 'transfer') continue;
    if (!byPerson.has(t.chargeTo)) byPerson.set(t.chargeTo, []);
    byPerson.get(t.chargeTo).push(t);
  }
  return Array.from(byPerson, ([person, items]) => {
    const sorted = [...items].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const total = sumCents(sorted);
    const received = sumCents(sorted.filter(t => t.paid));
    return { person, items: sorted, total: total / 100, received: received / 100, pending: (total - received) / 100 };
  }).sort((a, b) => b.pending - a.pending || b.total - a.total);
}

// Texto para mandar no WhatsApp. Usa o valor real mesmo com os valores ocultos na tela.
function chargeMessage(group, month) {
  const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const lines = group.items.map(t => `• ${t.description}: ${brl(expenseValue(t))}`);
  const total = group.received > 0
    ? [`Total: ${brl(group.total)}`, `Já pago: ${brl(group.received)}`, `Falta: ${brl(group.pending)}`]
    : [`Total: ${brl(group.total)}`];
  return [`${group.person}, ${formatMonthTitle(month).toLowerCase()}:`, ...lines, '', ...total].join('\n');
}

// Cópia pelo jeito antigo, para quando o navegador recusa a área de transferência moderna.
function legacyCopy(text) {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  return ok;
}

// No celular abre o menu de compartilhar (WhatsApp direto); no computador copia o texto.
async function shareText(text) {
  const isTouch = window.matchMedia?.('(pointer: coarse)').matches;
  if (isTouch && navigator.share) {
    try {
      await navigator.share({ text });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    return legacyCopy(text) ? 'copied' : 'failed';
  }
}

function PersonCharges({ group, month, onTogglePaid, onEdit, onCopied }) {
  const [open, setOpen] = useState(false);
  const done = group.pending === 0;

  const copy = async (e) => {
    e.stopPropagation();
    const result = await shareText(chargeMessage(group, month));
    if (result === 'copied') onCopied?.(`Resumo de ${group.person} copiado. É só colar no WhatsApp.`);
    if (result === 'failed') onCopied?.('Não deu para copiar neste aparelho.', 'error');
  };

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', '&:hover': { bgcolor: 'action.hover' } }}>
        <ButtonBase
          onClick={() => setOpen(v => !v)}
          aria-expanded={open}
          sx={{ flex: 1, minWidth: 0, minHeight: 56, pl: { xs: 2, sm: 2.5 }, pr: 1, gap: 1.5, justifyContent: 'flex-start' }}
        >
          <ExpandMoreIcon sx={{ fontSize: 18, color: 'text.secondary', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
          <Box sx={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
            <Typography variant="body2" fontWeight={600} noWrap>{group.person}</Typography>
            <Typography variant="caption" color="text.secondary">
              {group.items.length} {group.items.length === 1 ? 'item' : 'itens'}
              {group.received > 0 && !done && ` · ${formatBRL(group.received)} já pago`}
              {done && ' · tudo pago'}
            </Typography>
          </Box>
          <Box sx={{ textAlign: 'right' }}>
            <Typography
              variant="body2"
              fontWeight={600}
              sx={{ whiteSpace: 'nowrap', ...(done && { textDecoration: 'line-through', color: 'text.secondary' }) }}
            >
              {formatBRL(done ? group.total : group.pending)}
            </Typography>
            {!done && group.received > 0 && (
              <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>de {formatBRL(group.total)}</Typography>
            )}
          </Box>
        </ButtonBase>
        <Tooltip title="Copiar resumo para mandar no WhatsApp">
          <IconButton onClick={copy} aria-label={`Copiar resumo de ${group.person}`} sx={{ width: 44, height: 44, mr: { xs: 1, sm: 1.5 }, color: 'text.secondary' }}>
            <ContentCopyIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Box>

      {open && group.items.map(t => (
        <Box key={t.id} sx={{ display: 'flex', alignItems: 'center', pl: { xs: 5.5, sm: 6 }, pr: { xs: 1, sm: 1.5 }, '&:hover': { bgcolor: 'action.hover' } }}>
          <ButtonBase onClick={() => onEdit?.(t)} sx={{ flex: 1, minWidth: 0, minHeight: 48, gap: 1.5, justifyContent: 'space-between' }}>
            <Box sx={{ minWidth: 0, textAlign: 'left' }}>
              <Typography variant="body2" noWrap sx={t.paid ? { color: 'text.secondary', textDecoration: 'line-through' } : undefined}>{t.description}</Typography>
              <Typography variant="caption" color="text.secondary">{formatDayHeader(t.date)}{t.type === 'expense' ? ' · gasto' : ''}</Typography>
            </Box>
            <Typography variant="body2" sx={{ whiteSpace: 'nowrap', color: t.paid ? 'text.secondary' : 'text.primary' }}>{formatBRL(expenseValue(t))}</Typography>
          </ButtonBase>
          <Tooltip title={t.paid ? 'Marcar como não pago' : 'Marcar como pago'}>
            <IconButton onClick={() => onTogglePaid?.(t)} aria-label={t.paid ? 'Marcar como não pago' : 'Marcar como pago'} sx={{ width: 44, height: 44 }}>
              {t.paid ? <CheckCircleIcon color="secondary" fontSize="small" /> : <RadioButtonUncheckedIcon fontSize="small" sx={{ color: 'text.secondary' }} />}
            </IconButton>
          </Tooltip>
        </Box>
      ))}
    </Box>
  );
}

// "A cobrar": o que comprei para outras pessoas neste mês, somado por pessoa, para cobrar no fim do mês.
export function ChargesCard({ transactions = [], month, onTogglePaid, onEdit, onNotify }) {
  const groups = groupCharges(transactions);
  if (groups.length === 0) return null;
  const pending = groups.reduce((sum, g) => sum + g.pending, 0);

  return (
    <Card component="section" aria-labelledby="charges-heading" sx={{ py: 1 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', px: { xs: 2, sm: 2.5 }, minHeight: 48 }}>
        <Typography id="charges-heading" component="h2" variant="subtitle1">A cobrar</Typography>
        <Typography variant="body2" color="text.secondary">{pending > 0 ? formatBRL(pending) : 'tudo pago'}</Typography>
      </Box>
      {groups.map(g => (
        <PersonCharges key={g.person} group={g} month={month} onTogglePaid={onTogglePaid} onEdit={onEdit} onCopied={onNotify} />
      ))}
    </Card>
  );
}

