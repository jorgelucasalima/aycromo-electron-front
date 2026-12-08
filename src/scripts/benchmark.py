import sys
import json
import os
import yaml
import warnings

# Ignora warnings chatos do PyTorch/YOLO para não sujar o JSON
warnings.filterwarnings("ignore")

try:
    from ultralytics import YOLO
except ImportError:
    print(json.dumps({"error": "Biblioteca 'ultralytics' não instalada no Python."}))
    sys.exit(1)

import tempfile

def create_temp_yaml(images_path):
    """
    Cria um arquivo YAML temporário necessário para a validação do YOLO.
    """
    base_dir = os.path.dirname(images_path.rstrip('/\\'))
    
    yaml_content = {
        'path': os.path.abspath(base_dir),
        'train': 'images', 
        'val': 'images',
        'names': {0: 'cromossomo'}
    }
    
    # Salva na pasta TEMP do sistema operacional (ex: /tmp/temp_benchmark.yaml)
    # Isso impede que o Vite Dev Server veja o arquivo e cause um "page reload" da tela inteira!
    yaml_path = os.path.join(tempfile.gettempdir(), 'temp_benchmark.yaml')
    
    with open(yaml_path, 'w') as f:
        yaml.dump(yaml_content, f)
        
    return yaml_path

# Confiança mínima para manter uma predição no cálculo da mAP. A mAP integra a
# curva precisão x revocação em todos os limiares de confiança, então um corte
# alto (como o 0,15 usado antes) trunca a curva e subestima a métrica. 0,001 é o
# mesmo valor que o Ultralytics usa em model.val().
MIN_SCORE_FOR_MAP = 0.001


def _unavailable(model_path, reason, speed_ms=None):
    """Resultado em que a métrica não pôde ser calculada: nunca um valor estimado."""
    return {
        "model": os.path.basename(model_path) + " (Custom ONNX)",
        "map50": None,
        "map5095": None,
        "precision": None,
        "recall": None,
        "speed": round(speed_ms, 2) if speed_ms is not None else None,
        "metrics_available": False,
        "unavailable_reason": reason,
    }


def read_yolo_labels(label_path, orig_W, orig_H):
    """Lê um .txt no formato YOLO e devolve caixas [xmin, ymin, xmax, ymax] em pixels."""
    gts = []
    with open(label_path, 'r') as f:
        for line in f:
            parts = line.strip().split()
            if len(parts) >= 5:
                x_c, y_c, bw, bh = map(float, parts[1:5])
                gts.append([
                    (x_c - bw / 2) * orig_W,
                    (y_c - bh / 2) * orig_H,
                    (x_c + bw / 2) * orig_W,
                    (y_c + bh / 2) * orig_H,
                ])
    return gts


def run_custom_onnx_benchmark(model_path, dataset_images_path):
    """
    Avaliação de modelos ONNX que o Ultralytics não consegue validar
    (ex.: Faster R-CNN e RetinaNet exportados do torchvision, com saídas
    "boxes" e "scores" em pixels da entrada do modelo).

    Calcula mAP@50 e mAP@50:95 de verdade, no protocolo COCO (ver
    detection_metrics.py). Se faltar algum dado para o cálculo, devolve as
    métricas como None com o motivo em "unavailable_reason".
    """
    import onnxruntime as ort
    import cv2
    import numpy as np
    import time
    from detection_metrics import evaluate_detections

    session = ort.InferenceSession(model_path)
    inputs = session.get_inputs()
    outputs_meta = session.get_outputs()

    input_name = inputs[0].name
    input_shape = inputs[0].shape

    C = input_shape[1] if isinstance(input_shape[1], int) else 3
    H = input_shape[2] if isinstance(input_shape[2], int) else 224
    W = input_shape[3] if isinstance(input_shape[3], int) else 224

    out_names = [o.name for o in outputs_meta]
    if "boxes" not in out_names or "scores" not in out_names:
        return _unavailable(
            model_path,
            "Formato de saída do modelo não reconhecido: são necessárias as saídas "
            f"'boxes' e 'scores' (saídas encontradas: {', '.join(out_names)}).",
        )
    idx_boxes = out_names.index("boxes")
    idx_scores = out_names.index("scores")

    images = sorted(f for f in os.listdir(dataset_images_path) if f.lower().endswith(('.jpg', '.jpeg', '.png')))
    if not images:
        return _unavailable(model_path, "Nenhuma imagem encontrada na pasta do dataset.")

    label_dir = os.path.join(os.path.dirname(dataset_images_path.rstrip('/\\')), 'labels')
    if not os.path.isdir(label_dir):
        return _unavailable(model_path, f"Pasta de anotações não encontrada: {label_dir}")

    per_image = []
    images_with_labels = 0
    unreadable = 0
    inference_time = 0.0

    for img_name in images:
        img_path = os.path.join(dataset_images_path, img_name)
        label_path = os.path.join(label_dir, os.path.splitext(img_name)[0] + '.txt')

        img = cv2.imread(img_path)
        if img is None:
            unreadable += 1
            continue
        orig_H, orig_W = img.shape[:2]

        # Convenção YOLO: imagem sem .txt = imagem sem objetos.
        gts = []
        if os.path.exists(label_path):
            images_with_labels += 1
            gts = read_yolo_labels(label_path, orig_W, orig_H)

        if C == 1:
            img_processed = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
            img_resized = cv2.resize(img_processed, (W, H))
            img_input = img_resized.astype(np.float32) / 255.0
            img_input = np.expand_dims(img_input, axis=0)
            img_input = np.expand_dims(img_input, axis=0)
        else:
            img_processed = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
            img_resized = cv2.resize(img_processed, (W, H))
            img_input = img_resized.astype(np.float32) / 255.0
            img_input = np.transpose(img_input, (2, 0, 1))
            img_input = np.expand_dims(img_input, axis=0)

        t0 = time.time()
        outputs = session.run(None, {input_name: img_input})
        inference_time += time.time() - t0

        boxes = np.asarray(outputs[idx_boxes])
        scores = np.asarray(outputs[idx_scores])
        if boxes.ndim == 3 and boxes.shape[0] == 1: boxes = boxes[0]
        if scores.ndim == 2 and scores.shape[0] == 1: scores = scores[0]

        scale_x = orig_W / W
        scale_y = orig_H / H
        preds = []
        for i in range(len(scores)):
            conf = float(scores[i])
            if conf >= MIN_SCORE_FOR_MAP:
                preds.append([
                    float(boxes[i][0]) * scale_x,
                    float(boxes[i][1]) * scale_y,
                    float(boxes[i][2]) * scale_x,
                    float(boxes[i][3]) * scale_y,
                    conf,
                ])

        per_image.append({"gt": gts, "preds": preds})

    evaluated = len(per_image)
    speed_ms = (inference_time * 1000) / max(1, evaluated)

    if evaluated == 0:
        return _unavailable(model_path, "Nenhuma imagem do dataset pôde ser lida.")
    if images_with_labels == 0:
        return _unavailable(
            model_path,
            f"Nenhum arquivo de anotação (.txt) correspondente às imagens em {label_dir}.",
            speed_ms,
        )

    m = evaluate_detections(per_image)
    if m["map50"] is None:
        return _unavailable(model_path, m["unavailable_reason"], speed_ms)

    return {
        "model": os.path.basename(model_path) + " (Custom ONNX)",
        "map50": round(m["map50"], 4),
        "map5095": round(m["map5095"], 4),
        "precision": round(m["precision"], 4),
        "recall": round(m["recall"], 4),
        "speed": round(speed_ms, 2),
        "metrics_available": True,
        "unavailable_reason": None,
        "num_images": evaluated,
        "num_gt": m["num_gt"],
        "num_preds": m["num_preds"],
        "images_without_labels": evaluated - images_with_labels,
        "unreadable_images": unreadable,
    }

def main():
    try:
        # Argumentos vindos do Electron: [script, modelo, dataset]
        if len(sys.argv) < 3:
            print(json.dumps({"error": "Argumentos insuficientes enviado pelo Electron"}))
            return

        model_path = sys.argv[1]
        dataset_images_path = sys.argv[2]

        # 1. Resolve caminho absoluto do dataset se vier relativo
        if not os.path.isabs(dataset_images_path):
            # Tenta achar a pasta partindo do diretório atual
            possible_path = os.path.abspath(dataset_images_path)
            if os.path.exists(possible_path):
                dataset_images_path = possible_path
            else:
                # Tenta achar dentro da pasta public (electron dev)
                possible_path = os.path.join(os.getcwd(), 'public', dataset_images_path)
                if os.path.exists(possible_path):
                    dataset_images_path = possible_path

        if not os.path.exists(dataset_images_path):
            print(json.dumps({"error": f"Pasta do dataset não encontrada: {dataset_images_path}"}))
            return

        # 2. Cria o arquivo de configuração YAML (usado pelo YOLO)
        yaml_path = create_temp_yaml(dataset_images_path)

        # Configura hardware M1/GPU genérico para Pytorch
        import torch
        device = "cpu"
        if torch.cuda.is_available():
            device = "cuda:0"
        elif hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
            device = "mps"

        try:
            # ==========================================
            # TENTATIVA 1: VALIDAÇÃO NATIVA ULTRALYTICS
            # Suporta: .pt e .onnx (Desde que exportados via ultralytics)
            # ==========================================
            
            # Se for 'default', o ultralytics baixa sozinho, mas idealmente passamos o path
            # task='detect' força compatibilidade mesmo com onnx vazio de metadata
            model = YOLO(model_path, task='detect')

            # Executa a Validação
            metrics = model.val(data=yaml_path, verbose=False, plots=False, save=False, save_json=False, project=tempfile.gettempdir(), device=device, workers=0)

            output = {
                "model": os.path.basename(model_path),
                "map50": round(metrics.box.map50, 4),    # mAP @ 50%
                "map5095": round(metrics.box.map, 4),    # mAP @ 50-95%
                "precision": round(metrics.box.mp, 4),   # Média Precisão
                "recall": round(metrics.box.mr, 4),      # Média Recall
                "speed": round(metrics.speed['inference'], 2), # ms por imagem
                "metrics_available": True,
                "unavailable_reason": None,
            }
            
        except Exception as e_yolo:
            # ==========================================
            # TENTATIVA 2: AVALIAÇÃO ONNX CUSTOMIZADA
            # Se a ultralytics rejeitar o arquivo (ex: Faster R-CNN onnx), calculamos manual!
            # ==========================================
            output = run_custom_onnx_benchmark(model_path, dataset_images_path)

        # 6. Limpeza (Remove o arquivo temporário)
        if os.path.exists(yaml_path):
            os.remove(yaml_path)

        # 7. Retorna o JSON final
        print("___JSON_START___")
        print(json.dumps(output))
        print("___JSON_END___")
        sys.stdout.flush()

    except Exception as e:
        # Captura qualquer erro do Python e retorna como JSON de erro
        print(json.dumps({"error": str(e)}))

if __name__ == "__main__":
    main()