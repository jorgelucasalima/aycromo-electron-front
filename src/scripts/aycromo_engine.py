"""
Ponto de entrada único do motor de inferência do Aycromo.

O PyInstaller gera um só executável (modo --onedir) a partir deste arquivo, e o
Electron o chama com um subcomando:

    aycromo_engine detect    <modelo> <imagem1> [<imagem2> ...]
    aycromo_engine benchmark <modelo> <pasta_de_imagens>

Um executável único evita empacotar o PyTorch duas vezes (antes havia um binário
para a detecção e outro para o benchmark) e o modo --onedir evita que o
PyInstaller descompacte ~1 GB em uma pasta temporária a cada chamada, como
acontecia com --onefile.
"""
import os
import sys

# Garante que os módulos irmãos (detect_chromosomes, benchmark,
# detection_metrics) sejam encontrados quando o script roda sem empacotamento.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

COMANDOS = ("detect", "benchmark")


def main():
    if len(sys.argv) < 2 or sys.argv[1] not in COMANDOS:
        sys.stderr.write(
            "Uso: aycromo_engine {detect|benchmark} <modelo> <entradas...>\n"
        )
        sys.exit(2)

    comando = sys.argv[1]
    # Os módulos leem sys.argv como se tivessem sido chamados diretamente:
    # [script, modelo, ...].
    sys.argv = [comando] + sys.argv[2:]

    if comando == "detect":
        import detect_chromosomes
        detect_chromosomes.main()
    else:
        import benchmark
        benchmark.main()


if __name__ == "__main__":
    # Necessário para o multiprocessing do PyTorch/Ultralytics dentro do
    # executável congelado (sobretudo no Windows e no macOS).
    import multiprocessing
    multiprocessing.freeze_support()
    main()
