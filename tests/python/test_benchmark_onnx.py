"""Teste ponta a ponta do caminho ONNX do benchmark.py com um modelo ONNX mínimo
que sempre devolve as mesmas caixas. Garante que a mAP é calculada de fato e que,
quando falta dado, o resultado vem como "não disponível" (None), sem estimativa.
"""
import os
import sys
import types

import numpy as np
import pytest

cv2 = pytest.importorskip("cv2")
onnx = pytest.importorskip("onnx")
pytest.importorskip("onnxruntime")
from onnx import TensorProto, helper  # noqa: E402

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src", "scripts"))
# benchmark.py importa ultralytics no topo; o caminho ONNX não precisa dele.
sys.modules.setdefault("ultralytics", types.SimpleNamespace(YOLO=None))
import benchmark  # noqa: E402

IMG = 100  # imagem e entrada do modelo com o mesmo tamanho: sem reescala


def _modelo_constante(path, boxes, scores, nomes=("boxes", "scores")):
    """ONNX com entrada [1,3,IMG,IMG] e saídas constantes (ignora a imagem)."""
    b = np.asarray(boxes, dtype=np.float32).reshape(-1, 4)
    s = np.asarray(scores, dtype=np.float32).reshape(-1)
    nodes = [
        helper.make_node("Constant", [], [nomes[0]], value=helper.make_tensor("b", TensorProto.FLOAT, b.shape, b.flatten())),
        helper.make_node("Constant", [], [nomes[1]], value=helper.make_tensor("s", TensorProto.FLOAT, s.shape, s)),
    ]
    graph = helper.make_graph(
        nodes, "const",
        [helper.make_tensor_value_info("images", TensorProto.FLOAT, [1, 3, IMG, IMG])],
        [helper.make_tensor_value_info(nomes[0], TensorProto.FLOAT, list(b.shape)),
         helper.make_tensor_value_info(nomes[1], TensorProto.FLOAT, list(s.shape))],
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 13)])
    model.ir_version = 8
    onnx.save(model, str(path))
    return str(path)


def _dataset(tmp_path, labels):
    """labels: {nome_imagem: [linhas YOLO] ou None (sem .txt)}."""
    img_dir = tmp_path / "ds" / "images"
    lbl_dir = tmp_path / "ds" / "labels"
    img_dir.mkdir(parents=True)
    lbl_dir.mkdir()
    for name, lines in labels.items():
        cv2.imwrite(str(img_dir / f"{name}.png"), np.zeros((IMG, IMG, 3), dtype=np.uint8))
        if lines is not None:
            (lbl_dir / f"{name}.txt").write_text("\n".join(lines))
    return str(img_dir)


def test_map_real_para_onnx(tmp_path):
    # GT: caixa [10,10,30,30] (centro 0,2; lado 0,2). Predição idêntica + 1 FP.
    ds = _dataset(tmp_path, {"a": ["0 0.2 0.2 0.2 0.2"]})
    model = _modelo_constante(tmp_path / "m.onnx", [[10, 10, 30, 30], [60, 60, 80, 80]], [0.9, 0.5])
    r = benchmark.run_custom_onnx_benchmark(model, ds)
    assert r["metrics_available"] is True
    assert r["map50"] == pytest.approx(1.0)
    assert r["map5095"] == pytest.approx(1.0)
    assert r["precision"] == pytest.approx(1.0)
    assert r["recall"] == pytest.approx(1.0)
    assert r["num_gt"] == 1 and r["num_preds"] == 2


def test_nao_usa_mais_a_aproximacao_antiga(tmp_path):
    # FP com score maior que o TP: AP@50 = 0,5 e, como a caixa certa é perfeita,
    # AP = 0,5 em todos os limiares de IoU, logo mAP@50:95 = 0,5. A versão antiga
    # devolvia mAP@50:95 = 0,4 (mAP@50 x 0,8), valor sem base no cálculo.
    ds = _dataset(tmp_path, {"a": ["0 0.2 0.2 0.2 0.2"]})
    model = _modelo_constante(tmp_path / "m.onnx", [[60, 60, 80, 80], [10, 10, 30, 30]], [0.9, 0.8])
    r = benchmark.run_custom_onnx_benchmark(model, ds)
    assert r["map50"] == pytest.approx(0.5)
    assert r["map5095"] == pytest.approx(0.5)  # caixa perfeita: TP em todos os IoU


def test_sem_pasta_labels_fica_indisponivel(tmp_path):
    img_dir = tmp_path / "ds" / "images"
    img_dir.mkdir(parents=True)
    cv2.imwrite(str(img_dir / "a.png"), np.zeros((IMG, IMG, 3), dtype=np.uint8))
    model = _modelo_constante(tmp_path / "m.onnx", [[10, 10, 30, 30]], [0.9])
    r = benchmark.run_custom_onnx_benchmark(model, str(img_dir))
    assert r["metrics_available"] is False
    assert r["map50"] is None and r["map5095"] is None
    assert r["precision"] is None and r["recall"] is None
    assert "anotações" in r["unavailable_reason"]


def test_sem_nenhum_txt_fica_indisponivel(tmp_path):
    ds = _dataset(tmp_path, {"a": None, "b": None})
    model = _modelo_constante(tmp_path / "m.onnx", [[10, 10, 30, 30]], [0.9])
    r = benchmark.run_custom_onnx_benchmark(model, ds)
    assert r["metrics_available"] is False and r["map50"] is None


def test_labels_vazios_ficam_indisponiveis(tmp_path):
    ds = _dataset(tmp_path, {"a": []})
    model = _modelo_constante(tmp_path / "m.onnx", [[10, 10, 30, 30]], [0.9])
    r = benchmark.run_custom_onnx_benchmark(model, ds)
    assert r["metrics_available"] is False and r["map50"] is None


def test_saida_desconhecida_fica_indisponivel(tmp_path):
    ds = _dataset(tmp_path, {"a": ["0 0.2 0.2 0.2 0.2"]})
    model = _modelo_constante(tmp_path / "m.onnx", [[10, 10, 30, 30]], [0.9], nomes=("out0", "out1"))
    r = benchmark.run_custom_onnx_benchmark(model, ds)
    assert r["metrics_available"] is False and r["map50"] is None
    assert "boxes" in r["unavailable_reason"]
