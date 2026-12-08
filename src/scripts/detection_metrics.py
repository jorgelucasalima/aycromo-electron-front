"""
Métricas de detecção de objetos (classe única) no protocolo do COCO.

Este módulo não depende de PyTorch, Ultralytics nem OpenCV: recebe caixas já
em pixels da imagem original e devolve as métricas. É usado pelo benchmark.py
para avaliar modelos ONNX que o Ultralytics não consegue validar (ex.: Faster
R-CNN e RetinaNet exportados do torchvision).

Protocolo (o mesmo do pycocotools, COCOeval, iouType='bbox', areaRng='all'):

1. Em cada imagem, as predições são ordenadas por confiança decrescente e
   apenas as `max_dets` primeiras são mantidas (COCO: 100).
2. Para cada limiar de IoU t em {0,50; 0,55; ...; 0,95}, cada predição, na
   ordem de confiança, é casada com o ground truth ainda livre de maior IoU,
   desde que IoU >= t. Predição casada = verdadeiro positivo (TP); sem par =
   falso positivo (FP). Cada ground truth só pode ser casado uma vez.
3. Todas as predições do conjunto são reunidas e ordenadas por confiança.
   Com as somas acumuladas de TP e FP obtém-se a curva precisão × revocação.
4. A precisão é tornada monotônica (envelope: p(r) = max p(r') para r' >= r)
   e amostrada em 101 pontos de revocação {0; 0,01; ...; 1}. Pontos de
   revocação não alcançados pelo modelo valem 0. A AP é a média desses 101
   valores.
5. mAP@50 = AP com t = 0,50. mAP@50:95 = média das APs nos 10 limiares.
   Com uma única classe, mAP = AP.

Se não houver nenhuma caixa de ground truth no conjunto, a AP não é definida
e a função devolve None (o app mostra "não disponível"), nunca um número.
"""

import numpy as np

IOU_THRESHOLDS = np.linspace(0.5, 0.95, 10)
RECALL_POINTS = np.linspace(0.0, 1.0, 101)
COCO_MAX_DETS = 100


def box_iou(boxes_a, boxes_b):
    """IoU entre dois conjuntos de caixas [xmin, ymin, xmax, ymax] (pixels).

    Retorna uma matriz (len(a), len(b)). Sem o "+1" do VOC antigo, como no COCO.
    """
    a = np.asarray(boxes_a, dtype=np.float64).reshape(-1, 4)
    b = np.asarray(boxes_b, dtype=np.float64).reshape(-1, 4)
    if len(a) == 0 or len(b) == 0:
        return np.zeros((len(a), len(b)), dtype=np.float64)

    area_a = np.clip(a[:, 2] - a[:, 0], 0, None) * np.clip(a[:, 3] - a[:, 1], 0, None)
    area_b = np.clip(b[:, 2] - b[:, 0], 0, None) * np.clip(b[:, 3] - b[:, 1], 0, None)

    ix1 = np.maximum(a[:, None, 0], b[None, :, 0])
    iy1 = np.maximum(a[:, None, 1], b[None, :, 1])
    ix2 = np.minimum(a[:, None, 2], b[None, :, 2])
    iy2 = np.minimum(a[:, None, 3], b[None, :, 3])
    inter = np.clip(ix2 - ix1, 0, None) * np.clip(iy2 - iy1, 0, None)

    union = area_a[:, None] + area_b[None, :] - inter
    with np.errstate(divide="ignore", invalid="ignore"):
        iou = np.where(union > 0, inter / union, 0.0)
    return iou


def _match_image(pred_boxes, gt_boxes, iou_thresholds):
    """Casa as predições (já ordenadas por confiança) com o ground truth.

    Retorna uma matriz booleana (n_limiares, n_preds): True = TP naquele limiar.
    Segue a mesma regra do COCOeval.evaluateImg.
    """
    n_t = len(iou_thresholds)
    n_p = len(pred_boxes)
    tp = np.zeros((n_t, n_p), dtype=bool)
    if n_p == 0 or len(gt_boxes) == 0:
        return tp

    ious = box_iou(pred_boxes, gt_boxes)
    for ti, t in enumerate(iou_thresholds):
        gt_taken = np.zeros(len(gt_boxes), dtype=bool)
        for d in range(n_p):
            best = min(t, 1 - 1e-10)
            best_g = -1
            for g in range(len(gt_boxes)):
                if gt_taken[g]:
                    continue
                if ious[d, g] < best:
                    continue
                best = ious[d, g]
                best_g = g
            if best_g >= 0:
                gt_taken[best_g] = True
                tp[ti, d] = True
    return tp


def _interpolated_ap(tp_sorted, n_gt):
    """AP com interpolação de 101 pontos (COCO) para um único limiar de IoU."""
    tp_cum = np.cumsum(tp_sorted).astype(np.float64)
    fp_cum = np.cumsum(~tp_sorted).astype(np.float64)
    recall = tp_cum / n_gt
    precision = tp_cum / np.maximum(tp_cum + fp_cum, np.finfo(np.float64).eps)

    # Envelope: precisão máxima à direita de cada ponto.
    precision = precision.tolist()
    for i in range(len(precision) - 1, 0, -1):
        if precision[i] > precision[i - 1]:
            precision[i - 1] = precision[i]

    q = np.zeros(len(RECALL_POINTS), dtype=np.float64)
    idx = np.searchsorted(recall, RECALL_POINTS, side="left")
    for ri, pi in enumerate(idx):
        if pi < len(precision):
            q[ri] = precision[pi]
    return float(np.mean(q))


def evaluate_detections(images, max_dets=COCO_MAX_DETS):
    """Calcula mAP@50, mAP@50:95, precisão e revocação de um conjunto de imagens.

    `images` é uma lista de dicionários, um por imagem:
        {"gt": [[xmin, ymin, xmax, ymax], ...],
         "preds": [[xmin, ymin, xmax, ymax, score], ...]}
    Coordenadas em pixels da imagem original.

    Retorna um dicionário. Quando a métrica não pode ser calculada (nenhuma
    caixa de ground truth), os valores vêm como None e `unavailable_reason`
    explica o motivo.

    Precisão e revocação são as do ponto da curva (IoU 0,50) que maximiza o F1,
    o mesmo critério que o Ultralytics usa para relatar P e R.
    """
    n_gt = 0
    all_scores = []
    all_tp = []

    for img in images:
        gt = np.asarray(img.get("gt", []), dtype=np.float64).reshape(-1, 4)
        preds = np.asarray(img.get("preds", []), dtype=np.float64).reshape(-1, 5)
        n_gt += len(gt)
        if len(preds) == 0:
            continue
        order = np.argsort(-preds[:, 4], kind="mergesort")[:max_dets]
        preds = preds[order]
        all_scores.append(preds[:, 4])
        all_tp.append(_match_image(preds[:, :4], gt, IOU_THRESHOLDS))

    n_preds = int(sum(len(s) for s in all_scores))
    result = {
        "map50": None,
        "map5095": None,
        "precision": None,
        "recall": None,
        "num_gt": int(n_gt),
        "num_preds": n_preds,
        "unavailable_reason": None,
    }

    if n_gt == 0:
        result["unavailable_reason"] = (
            "Nenhuma caixa de ground truth encontrada no conjunto; "
            "a mAP não é definida sem anotações."
        )
        return result

    if n_preds == 0:
        # Métrica definida: o modelo não detectou nada, AP = 0 e revocação = 0.
        result.update(map50=0.0, map5095=0.0, precision=0.0, recall=0.0)
        return result

    scores = np.concatenate(all_scores)
    tp = np.concatenate(all_tp, axis=1)
    order = np.argsort(-scores, kind="mergesort")
    tp = tp[:, order]

    aps = np.array([_interpolated_ap(tp[ti], n_gt) for ti in range(len(IOU_THRESHOLDS))])

    tp50 = tp[0]
    tp_cum = np.cumsum(tp50)
    fp_cum = np.cumsum(~tp50)
    prec = tp_cum / (tp_cum + fp_cum)
    rec = tp_cum / n_gt
    f1 = np.where(prec + rec > 0, 2 * prec * rec / np.maximum(prec + rec, 1e-16), 0.0)
    best = int(np.argmax(f1))

    result.update(
        map50=float(aps[0]),
        map5095=float(np.mean(aps)),
        precision=float(prec[best]),
        recall=float(rec[best]),
    )
    return result
