"""Testes do cálculo de mAP (protocolo COCO) usado no benchmark de modelos ONNX.

Rodar: python -m pytest tests/python
"""
import os
import sys

import numpy as np
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src", "scripts"))

from detection_metrics import box_iou, evaluate_detections  # noqa: E402


def test_box_iou_basico():
    iou = box_iou([[0, 0, 10, 10]], [[0, 0, 10, 10], [5, 0, 15, 10], [20, 20, 30, 30]])
    np.testing.assert_allclose(iou, [[1.0, 50 / 150, 0.0]])


def test_predicoes_perfeitas_dao_map_1():
    gt = [[0, 0, 10, 10], [20, 20, 40, 40]]
    imgs = [{"gt": gt, "preds": [b + [0.9] for b in gt]}]
    m = evaluate_detections(imgs)
    assert m["map50"] == pytest.approx(1.0)
    assert m["map5095"] == pytest.approx(1.0)
    assert m["precision"] == pytest.approx(1.0)
    assert m["recall"] == pytest.approx(1.0)


def test_metade_dos_objetos_detectados():
    # 2 GT, 1 detecção perfeita: precisão 1 até revocação 0,5 -> 51 dos 101 pontos.
    imgs = [{"gt": [[0, 0, 10, 10], [20, 20, 30, 30]], "preds": [[0, 0, 10, 10, 0.9]]}]
    m = evaluate_detections(imgs)
    assert m["map50"] == pytest.approx(51 / 101)
    assert m["recall"] == pytest.approx(0.5)
    assert m["precision"] == pytest.approx(1.0)


def test_falso_positivo_com_confianca_maior_reduz_ap():
    # FP com score 0,9 antes do TP com 0,8: precisão 0,5 em revocação 1 -> AP = 0,5.
    imgs = [{"gt": [[0, 0, 10, 10]], "preds": [[50, 50, 60, 60, 0.9], [0, 0, 10, 10, 0.8]]}]
    m = evaluate_detections(imgs)
    assert m["map50"] == pytest.approx(0.5)


def test_map5095_depende_do_iou():
    # IoU = 0,8 exato (caixa deslocada): TP nos limiares 0,50..0,80 (7 de 10).
    gt = [[0, 0, 10, 10]]
    pred = [[0, 0, 10, 8, 0.9]]  # interseção 80, união 100
    m = evaluate_detections([{"gt": gt, "preds": pred}])
    assert m["map50"] == pytest.approx(1.0)
    assert m["map5095"] == pytest.approx(0.7)


def test_deteccao_duplicada_conta_como_falso_positivo():
    gt = [[0, 0, 10, 10]]
    preds = [[0, 0, 10, 10, 0.9], [0, 0, 10, 10, 0.8]]
    m = evaluate_detections([{"gt": gt, "preds": preds}])
    assert m["map50"] == pytest.approx(1.0)  # o FP vem depois de revocação 1
    assert m["precision"] == pytest.approx(1.0)  # ponto de F1 máximo é o 1º


def test_sem_predicoes_da_zero():
    m = evaluate_detections([{"gt": [[0, 0, 10, 10]], "preds": []}])
    assert m["map50"] == 0.0 and m["map5095"] == 0.0 and m["recall"] == 0.0


def test_sem_ground_truth_e_indisponivel():
    m = evaluate_detections([{"gt": [], "preds": [[0, 0, 10, 10, 0.9]]}])
    assert m["map50"] is None and m["map5095"] is None
    assert m["precision"] is None and m["recall"] is None
    assert m["unavailable_reason"]


def test_max_dets_por_imagem():
    gt = [[i * 20, 0, i * 20 + 10, 10] for i in range(3)]
    preds = [b + [0.9 - 0.1 * i] for i, b in enumerate(gt)]
    m = evaluate_detections([{"gt": gt, "preds": preds}], max_dets=2)
    assert m["num_preds"] == 2
    assert m["recall"] == pytest.approx(2 / 3)


def _caso_aleatorio(rng, n_imgs=15):
    imgs = []
    for _ in range(n_imgs):
        n_gt = int(rng.integers(0, 12))
        xy = rng.uniform(0, 400, size=(n_gt, 2))
        wh = rng.uniform(10, 80, size=(n_gt, 2))
        gt = np.hstack([xy, xy + wh])
        preds = []
        for g in gt:
            if rng.random() < 0.8:
                b = g + rng.normal(0, 6, size=4)
                # mantém a caixa válida (xmax > xmin, ymax > ymin)
                b = [min(b[0], b[2]), min(b[1], b[3]), max(b[0], b[2]) + 1, max(b[1], b[3]) + 1]
                preds.append(b + [float(rng.uniform(0.2, 1.0))])
        for _ in range(int(rng.integers(0, 6))):
            xy = rng.uniform(0, 400, size=2)
            wh = rng.uniform(10, 80, size=2)
            preds.append([*xy, *(xy + wh), float(rng.uniform(0.0, 0.7))])
        imgs.append({"gt": gt.tolist(), "preds": preds})
    return imgs


def _pycocotools(imgs):
    from pycocotools.coco import COCO
    from pycocotools.cocoeval import COCOeval

    images, anns, dets = [], [], []
    aid = 1
    for i, img in enumerate(imgs):
        images.append({"id": i, "width": 1000, "height": 1000})
        for b in img["gt"]:
            w, h = b[2] - b[0], b[3] - b[1]
            anns.append({"id": aid, "image_id": i, "category_id": 1, "bbox": [b[0], b[1], w, h],
                         "area": w * h, "iscrowd": 0})
            aid += 1
        for p in img["preds"]:
            dets.append({"image_id": i, "category_id": 1,
                         "bbox": [p[0], p[1], p[2] - p[0], p[3] - p[1]], "score": p[4]})
    gt = COCO()
    gt.dataset = {"images": images, "annotations": anns, "categories": [{"id": 1, "name": "c"}]}
    gt.createIndex()
    dt = gt.loadRes(dets)
    ev = COCOeval(gt, dt, "bbox")
    ev.evaluate()
    ev.accumulate()
    ev.summarize()
    return ev.stats[1], ev.stats[0]  # AP@0.50, AP@[.50:.95]


@pytest.mark.parametrize("seed", range(20))
def test_igual_ao_pycocotools(seed):
    pytest.importorskip("pycocotools")
    imgs = _caso_aleatorio(np.random.default_rng(seed))
    ref50, ref5095 = _pycocotools(imgs)
    m = evaluate_detections(imgs)
    assert m["map50"] == pytest.approx(ref50, abs=1e-9)
    assert m["map5095"] == pytest.approx(ref5095, abs=1e-9)
