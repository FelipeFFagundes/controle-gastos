import { useState } from 'react';
import { Alert, Button } from '@mui/material';
import { useAppUpdateAvailable, applyAppUpdate } from '../appUpdate';

// Faixa fixa no topo quando sai uma versão nova. Fica fora do App: aparece até na tela do PIN
// e não some quando outro aviso (toast) aparece.
export function UpdateBanner() {
  const available = useAppUpdateAvailable();
  const [updating, setUpdating] = useState(false);
  if (!available) return null;

  const update = () => {
    setUpdating(true);
    applyAppUpdate();
  };

  return (
    <Alert
      severity="info"
      variant="filled"
      role="status"
      action={(
        <Button color="inherit" size="small" disabled={updating} onClick={update} sx={{ fontWeight: 700, minHeight: 40 }}>
          {updating ? 'Atualizando…' : 'Atualizar app'}
        </Button>
      )}
      sx={{
        position: 'sticky',
        top: 0,
        zIndex: (theme) => theme.zIndex.appBar + 1,
        borderRadius: 0,
        alignItems: 'center',
        pt: 'calc(6px + env(safe-area-inset-top))'
      }}
    >
      Nova versão do app disponível.
    </Alert>
  );
}
