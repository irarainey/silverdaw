"""Export drums and bass from Silverdaw's published 8-second rhythm ONNX.

Usage: python export_2stem.py <original.onnx> <new.onnx>
The original FP16 weights are copied without conversion or retracing.
"""

import argparse
import hashlib
import json
from pathlib import Path

import onnx
from onnx import numpy_helper

# These node names belong to this exact input, even if the download changes.
SOURCE_SHA256 = "4bac38e42c085b5d69964e2b7ff161318a1315122c10b025c718b20e94d85d6b"


def export(source: Path, destination: Path) -> None:
    data = source.read_bytes()
    if hashlib.sha256(data).hexdigest() != SOURCE_SHA256:
        raise ValueError("Expected the published four-stem rhythm model")
    model = onnx.load_model_from_string(data)
    del data
    graph = model.graph
    metadata = {p.key: p for p in model.metadata_props}
    stems = json.loads(metadata["stems"].value)
    if stems != ["drums", "bass", "other", "vocals"]:
        raise ValueError(f"Unexpected stem order: {stems}")

    nodes = {node.name: node for node in graph.node}
    stack = nodes["/Concat_17"]
    if list(stack.input) != [f"/Unsqueeze_{i}_output_0" for i in range(2, 6)]:
        raise ValueError("Unexpected mask stack")
    del stack.input[2:]

    # The stack and the two stereo outputs are reshaped with fixed stem counts.
    for name in ("/Constant_106", "/Constant_108", "/Constant_109"):
        tensor = nodes[name].attribute[0].t
        shape = numpy_helper.to_array(tensor).copy()
        if shape.size != 5 or shape[1] != 4:
            raise ValueError(f"Unexpected shape at {name}: {shape}")
        shape[1] = 2
        tensor.CopyFrom(numpy_helper.from_array(shape))
    for output in graph.output:
        output.type.tensor_type.shape.dim[1].dim_value = 2
    metadata["num_stems"].value = "2"
    metadata["stems"].value = json.dumps(stems[:2])

    # Walk backwards so unused estimators, including their weight casts, disappear.
    needed = {output.name for output in graph.output}
    for i in reversed(range(len(graph.node))):
        node = graph.node[i]
        if needed.intersection(node.output):
            needed.update(node.input)
        else:
            del graph.node[i]
    for i in reversed(range(len(graph.initializer))):
        if graph.initializer[i].name not in needed:
            del graph.initializer[i]

    onnx.checker.check_model(model, full_check=True)
    payload = model.SerializeToString()
    destination.parent.mkdir(parents=True, exist_ok=True)
    with destination.open("xb") as output:
        output.write(payload)
    print(f"{destination}: {len(payload)} bytes, SHA-256 {hashlib.sha256(payload).hexdigest()}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    export(args.source, args.destination)
