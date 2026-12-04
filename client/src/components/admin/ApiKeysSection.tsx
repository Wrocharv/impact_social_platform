import { useState } from "react";
import { Copy, KeyRound, Plug, Plus, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

type Scope = "read" | "write" | "admin";

const SCOPES: Record<Scope, { label: string; help: string; badge: string }> = {
  read: { label: "Leitura", help: "Só consulta: campanhas, doações, sócios, carnês. Não muda nada.", badge: "bg-sky-100 text-sky-800" },
  write: { label: "Leitura e escrita", help: "Consulta e altera (registrar pagamento, criar carnê, editar campanha). Não mexe em administradores.", badge: "bg-amber-100 text-amber-800" },
  admin: { label: "Administrador", help: "Tudo, inclusive administradores, chaves e consulta SQL de leitura no banco.", badge: "bg-red-100 text-red-800" },
};

function copiar(texto: string, aviso = "Copiado!") {
  navigator.clipboard.writeText(texto).then(
    () => toast.success(aviso),
    () => toast.error("Não consegui copiar. Selecione e copie manualmente."),
  );
}

function data(d: Date | string | null | undefined) {
  if (!d) return "—";
  return new Date(d).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export default function ApiKeysSection() {
  const utils = trpc.useUtils();
  const listQuery = trpc.apiKeys.list.useQuery();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<Scope>("read");
  const [created, setCreated] = useState<{ key: string; name: string; scope: Scope } | null>(null);
  const [revoking, setRevoking] = useState<{ id: number; name: string } | null>(null);

  const origin = typeof window !== "undefined" ? window.location.origin : "https://www.parceriadobem.com.br";

  const createMutation = trpc.apiKeys.create.useMutation({
    onSuccess: (r) => {
      setCreated({ key: r.key, name: r.name, scope: r.scope as Scope });
      utils.apiKeys.list.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const revokeMutation = trpc.apiKeys.revoke.useMutation({
    onSuccess: () => {
      toast.success("Chave revogada. Ela para de funcionar na hora.");
      setRevoking(null);
      utils.apiKeys.list.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const abrir = () => {
    setName("");
    setScope("read");
    setCreated(null);
    setOpen(true);
  };

  const keys = listQuery.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#228B22]/10 text-[#228B22]">
            <Plug className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-[#243128]">Conexões (API e MCP)</h2>
            <p className="text-sm text-[#66736a]">Chaves para o Claude ou outros sistemas acessarem o Parceria do Bem — leitura, escrita ou administrador.</p>
          </div>
        </div>
        <Button className="gap-2 bg-[#228B22] hover:bg-[#1a6b1a]" onClick={abrir}>
          <Plus className="h-4 w-4" /> Nova chave
        </Button>
      </div>

      <Card className="p-5 md:p-6">
        {listQuery.isLoading ? (
          <p className="text-sm text-[#66736a]">Carregando...</p>
        ) : listQuery.isError ? (
          <p className="text-sm text-[#b42318]">Não foi possível carregar as chaves.</p>
        ) : keys.length === 0 ? (
          <p className="text-sm text-[#66736a]">Nenhuma chave criada ainda.</p>
        ) : (
          <ul className="divide-y divide-[#e7ece8]">
            {keys.map((k) => {
              const s = SCOPES[k.scope as Scope];
              const revogada = Boolean(k.revokedAt);
              return (
                <li key={k.id} className={`flex flex-wrap items-center justify-between gap-3 py-3 ${revogada ? "opacity-50" : ""}`}>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <KeyRound className="h-4 w-4 text-[#66736a]" aria-hidden="true" />
                      <span className="font-semibold text-[#243128]">{k.name}</span>
                      <Badge className={`${s.badge} hover:${s.badge}`}>{s.label}</Badge>
                      {revogada && <Badge variant="outline">Revogada</Badge>}
                    </div>
                    <p className="mt-1 font-mono text-xs text-[#66736a]">{k.keyPrefix}…</p>
                    <p className="text-xs text-[#66736a]">
                      Criada em {data(k.createdAt)} · Último uso: {data(k.lastUsedAt)}
                      {revogada ? ` · Revogada em ${data(k.revokedAt)}` : ""}
                    </p>
                  </div>
                  {!revogada && (
                    <Button variant="outline" size="sm" className="gap-1 text-[#b42318]" onClick={() => setRevoking({ id: k.id, name: k.name })}>
                      <Trash2 className="h-4 w-4" /> Revogar
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{created ? "Chave criada" : "Nova chave de acesso"}</DialogTitle>
          </DialogHeader>

          {!created ? (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                createMutation.mutate({ name, scope });
              }}
            >
              <div className="space-y-1">
                <label className="text-sm font-medium">Nome (para você reconhecer)</label>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Claude do Pr. Wellington" required minLength={2} />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium">Nível de acesso</label>
                <Select value={scope} onValueChange={(v: Scope) => setScope(v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(SCOPES) as Scope[]).map((s) => (
                      <SelectItem key={s} value={s}>{SCOPES[s].label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-[#66736a]">{SCOPES[scope].help}</p>
              </div>
              <Button type="submit" className="w-full bg-[#228B22] hover:bg-[#1a6b1a]" disabled={createMutation.isPending}>
                {createMutation.isPending ? "Criando..." : "Criar chave"}
              </Button>
            </form>
          ) : (
            <div className="space-y-4 text-sm">
              <p className="rounded-md bg-amber-50 p-3 text-amber-900">
                Copie agora. Por segurança, a chave <strong>não aparece de novo</strong>. Se perder, revogue e crie outra.
              </p>

              <div className="space-y-1">
                <p className="font-medium">1. Conector para o Claude (MCP)</p>
                <div className="flex gap-2">
                  <Input readOnly value={`${origin}/mcp/${created.key}`} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
                  <Button type="button" variant="outline" size="icon" onClick={() => copiar(`${origin}/mcp/${created.key}`, "Endereço do conector copiado!")}>
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
                <p className="text-xs text-[#66736a]">
                  No Claude: Configurações → Conectores → Adicionar conector personalizado → cole este endereço. Esse endereço já leva a chave: não compartilhe.
                </p>
              </div>

              <div className="space-y-1">
                <p className="font-medium">2. Chave para outros sistemas (API)</p>
                <div className="flex gap-2">
                  <Input readOnly value={created.key} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
                  <Button type="button" variant="outline" size="icon" onClick={() => copiar(created.key, "Chave copiada!")}>
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
                <p className="text-xs text-[#66736a]">
                  Envie no cabeçalho <code>Authorization: Bearer &lt;chave&gt;</code>. Endereços: <code>{origin}/api/v1/me</code>, <code>/api/v1/acoes</code>, <code>/api/v1/acoes/&lt;ação&gt;</code>.
                </p>
              </div>

              <Button className="w-full" variant="outline" onClick={() => setOpen(false)}>Já copiei, fechar</Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(revoking)} onOpenChange={(o) => !o && setRevoking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revogar a chave "{revoking?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              Tudo que usa essa chave (o conector do Claude ou outro sistema) perde o acesso na hora. Não dá para desfazer — depois é só criar outra.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction className="bg-[#b42318] hover:bg-[#8f1c13]" onClick={() => revoking && revokeMutation.mutate({ id: revoking.id })}>
              Revogar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
