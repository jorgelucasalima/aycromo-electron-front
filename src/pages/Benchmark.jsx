import React, { useState, useEffect } from 'react';

// Datasets Fixos
const DATASETS_ESTATICOS = [
  { id: 'ds-interno', name: 'Dataset Interno (Padrão)', path: 'datasets/yolo/images', type: 'local' },
];

// Métrica ausente (null/undefined) aparece como "Não disponível", nunca como número.
const disponivel = (v) => typeof v === 'number' && Number.isFinite(v);
const fmtPct = (v) => (disponivel(v) ? `${(v * 100).toFixed(2)}%` : null);
const fmtNum = (v) => (disponivel(v) ? v.toFixed(4) : null);

// Destaca o melhor modelo só quando há mais de um resultado e a maior mAP@50
// (com 4 casas) não está empatada.
const unicoMelhor = (lista) => {
  const vals = lista.map((r) => r.map50).filter(disponivel).map((v) => Number(v.toFixed(4))).sort((a, b) => b - a);
  return vals.length > 1 && vals[0] > vals[1];
};

function Celula({ valor, motivo, className = '' }) {
  if (valor !== null) return <td className={className}>{valor}</td>;
  return (
    <td className="text-gray-400 italic" title={motivo || 'Métrica não disponível'}>
      Não disponível
    </td>
  );
}

export default function Benchmark() {
  // --- ESTADOS DE CONFIGURAÇÃO ---
  const [modelos, setModelos] = useState([{ id: 'yolo-base', name: 'YOLO v11 (Padrão)', path: 'best-yolo11.pt', framework: 'YOLO' }]);
  const [modeloAtivo, setModeloAtivo] = useState(null);
  const [datasets, setDatasets] = useState(DATASETS_ESTATICOS);
  const [datasetAtivo, setDatasetAtivo] = useState(DATASETS_ESTATICOS[0]);
  
  // --- ESTADOS DO BENCHMARK ---
  const [resultados, setResultados] = useState([]);
  const [processing, setProcessing] = useState(false);
  const [logs, setLogs] = useState([]);
  const [progresso, setProgresso] = useState(0);

  useEffect(() => {
    // Carregar dados salvos
    const mSalvos = JSON.parse(localStorage.getItem('modelos_ia') || '[]');
    const dSalvos = JSON.parse(localStorage.getItem('datasets_ia') || '[]');
    
    // Mesclar com padrões
    const padroes = [{ id: 'yolo-base', name: 'YOLO v11 (Padrão)', path: 'best-yolo11.pt', framework: 'YOLO' }];
    const filtrados = mSalvos.filter((m) => m.path !== 'default' && m.id !== 'yolo-v11' && m.path !== 'best-yolo11.pt');
    const todosModelos = [...padroes, ...filtrados];

    setModelos(todosModelos);
    if(todosModelos.length > 0) setModeloAtivo(todosModelos[0]);
    setDatasets([...DATASETS_ESTATICOS, ...dSalvos]);
  }, []);

  // --- FUNÇÃO DO BENCHMARK ---
  const rodarBenchmark = async () => {
    if (!datasetAtivo) return alert("Selecione um dataset.");
    if (datasetAtivo.type === 'remote') return alert("Use um dataset local com pasta /labels.");
    if (!modeloAtivo) return alert("Selecione um modelo primeiro.");
    
    setProcessing(true);
    // O log é mantido entre execuções para mostrar a sequência de modelos testados.
    setProgresso(0);

    const modelo = modeloAtivo;

    // Falso progresso para dar feedback visual durante a longa inferência backend
    const progressoInterval = setInterval(() => {
      setProgresso(prev => (prev < 95 ? prev + 0.5 : prev)); // Avança 0.5% a cada 500ms
    }, 500);

    try {
      setLogs(prev => [...prev, `Testando ${modelo.name}... (1/1)`]);
      
      const metricas = await window.electronAPI.runBenchmarkMetrics({
          modeloPath: (modelo.path === 'default' || modelo.id === 'yolo-v11' || modelo.id === 'yolo-base') ? 'best-yolo11.pt' : modelo.path,
          datasetPath: datasetAtivo.path
      });

      if (metricas.error) throw new Error(metricas.error);
      if (metricas.unavailable_reason) {
        setLogs(prev => [...prev, `Métricas não disponíveis para ${modelo.name}: ${metricas.unavailable_reason}`]);
      }
      
      // Atualiza ou insere o resultado para montarmos a tabela comparativa um por vez
      setResultados(prev => {
         const anteriores = prev.filter(r => r.name !== modelo.name);
         return [...anteriores, { ...metricas, name: modelo.name }];
      });
      clearInterval(progressoInterval);
      setProgresso(100);
    } catch (err) {
      console.error(err);
      clearInterval(progressoInterval);
      setProgresso(0);
      setLogs(prev => [...prev, `Erro em ${modelo.name}: ${err.message}`]);
    }
    
    setProcessing(false);
  };

  return (
    <div className="p-4 pb-20">
      <h1 className="text-4xl font-extrabold text-gray-900 mb-8">Benchmark</h1>

      {/* --- SEÇÃO 1: CONFIGURAÇÃO --- */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 mb-12">
        {/* Card Modelos */}
        <div className="bg-white p-6 rounded-xl shadow border border-gray-200">
          <h2 className="text-lg font-bold mb-4 flex justify-between">
            Modelos Disponíveis
          </h2>
          <div className="space-y-2 max-h-40 overflow-y-auto">
            {modelos.map(m => (
              <div 
                key={m.id} 
                onClick={() => setModeloAtivo(m)}
                className={`flex justify-between p-3 rounded border cursor-pointer flex-col sm:flex-row gap-1 ${modeloAtivo?.id === m.id ? 'border-green-500 bg-green-50' : 'bg-gray-50 hover:bg-gray-100'}`}
              >
                <span className="font-medium truncate">{m.name}</span>
                <span className="text-xs bg-white border border-gray-200 px-2 py-1 rounded w-fit">{m.framework}</span>
              </div>
            ))}
          </div>
        </div>
 
        {/* Card Datasets */}
        <div className="bg-white p-6 rounded-xl shadow border border-gray-200">
          <h2 className="text-lg font-bold mb-4 flex justify-between">
            Dataset de Teste
          </h2>
          <div className="space-y-2 max-h-40 overflow-y-auto">
            {datasets.map(ds => (
              <div 
                key={ds.id} 
                onClick={() => setDatasetAtivo(ds)}
                className={`flex justify-between p-3 rounded border cursor-pointer ${datasetAtivo?.id === ds.id ? 'border-green-500 bg-green-50' : 'bg-gray-50'}`}
              >
                <span className="font-medium truncate">{ds.name}</span>
                <span className="text-xs">{ds.type}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="divider"></div>

      {/* --- SEÇÃO 2: TABELA COMPARATIVA --- */}
      <div className="mt-8">
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-2xl font-bold">Resultados do Benchmark</h2>
          <button 
            onClick={rodarBenchmark} 
            disabled={processing || !datasetAtivo || !modeloAtivo}
            className={`btn btn-primary bg-blue-600 ${processing ? 'loading' : ''}`}
          >
            {processing ? 'Processando...' : 'Rodar Benchmark'}
          </button>
        </div>

        {/* Barra de Progresso */}
        {processing && (
          <div className="mb-4 bg-white p-4 rounded-xl shadow border border-gray-200">
            <div className="flex justify-between text-sm mb-2 text-gray-700 font-semibold">
              <span>Progresso da Avaliação</span>
              <span>{Math.round(progresso)}%</span>
            </div>
            <div className="w-full bg-gray-200 rounded-full h-3 overflow-hidden">
              <div 
                className="bg-blue-600 h-full transition-all duration-300 ease-out" 
                style={{ width: `${progresso}%` }}
              ></div>
            </div>
          </div>
        )}

        <div className="overflow-x-auto bg-white rounded-xl shadow border">
          <table className="table w-full">
            <thead className="bg-gray-100">
              <tr>
                <th>Modelo</th>
                <th>mAP@50</th>
                <th>mAP@50:95</th>
                <th>Precisão</th>
                <th>Recall</th>
                <th>Velocidade</th>
              </tr>
            </thead>
            <tbody>
              {resultados.length === 0 ? (
                <tr><td colSpan="6" className="text-center py-8 text-gray-400">Nenhum teste executado ainda.</td></tr>
              ) : (
                [...resultados].sort((a,b) => (disponivel(b.map50) ? b.map50 : -1) - (disponivel(a.map50) ? a.map50 : -1)).map((res, idx) => (
                  <tr key={idx} className="hover:bg-gray-50">
                    <td className="font-bold">{res.name} {idx===0 && unicoMelhor(resultados) && <span className="ml-2 text-xs font-semibold bg-green-100 text-green-700 border border-green-200 px-2 py-0.5 rounded">Melhor mAP@50</span>}</td>
                    <Celula valor={fmtPct(res.map50)} motivo={res.unavailable_reason} className="text-green-600 font-bold" />
                    <Celula valor={fmtPct(res.map5095)} motivo={res.unavailable_reason} className="text-green-600" />
                    <Celula valor={fmtNum(res.precision)} motivo={res.unavailable_reason} />
                    <Celula valor={fmtNum(res.recall)} motivo={res.unavailable_reason} />
                    <Celula valor={disponivel(res.speed) ? `${res.speed} ms` : null} />
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        
        {/* Terminal de Logs */}
        <div className="mt-4 p-3 bg-gray-900 text-green-400 font-mono text-xs h-32 overflow-y-auto rounded-lg">
           {logs.map((l, i) => <div key={i}>{l}</div>)}
        </div>
      </div>
    </div>
  );
}