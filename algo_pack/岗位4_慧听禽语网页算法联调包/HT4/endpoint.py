import numpy as np
def short_time_energy(signal, frame_size, hop_length):
    # 计算短时能量
    energy = np.array([
        np.sum(signal[i:i + frame_size] ** 2)
        for i in range(0, len(signal), hop_length)
    ])
    return energy


def zero_crossing_rate(signal, frame_size, hop_length):
    # 计算过零率
    zcr = []

    for i in range(0, len(signal), hop_length):
        frame = signal[i:i + frame_size]

        if len(frame) < 2:
            zcr.append(0)
            continue

        crossings = np.sum(np.abs(np.diff(np.sign(frame)))) / 2
        zcr.append(crossings / len(frame))

    return np.array(zcr)


def double_threshold_endpoint_detection(energy, zcr, high_threshold, low_threshold, zcr_threshold):
    # 短时能量 + 过零率的双阈值端点检测
    events = []
    is_event = False

    min_len = min(len(energy), len(zcr))

    for i in range(min_len):
        e = energy[i]
        z = zcr[i]

        # 事件开始：短时能量超过高阈值
        if e > high_threshold and not is_event:
            start = i
            is_event = True

        # 事件结束：短时能量低于低阈值，同时过零率低于阈值
        elif e < low_threshold and z < zcr_threshold and is_event:
            end = i
            is_event = False
            events.append((start, end))

    if is_event:
        events.append((start, min_len - 1))

    return events


