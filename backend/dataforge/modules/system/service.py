"""Stateful system monitoring service owned by :class:`AppContext`."""

from __future__ import annotations

import platform
import threading

import psutil

from dataforge.modules.system.gpu_memory import GpuProcessMemory, GpuProcessMemoryCache
from dataforge.modules.system.performance import (
    GpuDetails,
    RateMeter,
    SystemPerformance,
    _core_loads,
    _cpu_clock,
    _disk_bytes,
    _network_bytes,
    _os_name,
    _swap,
    _uptime_seconds,
    disk_usage,
    gpu_details,
    read_process_figures,
)
from dataforge.modules.system.specs import SystemSpecs, SystemSpecsReader
from dataforge.platform.settings import SettingsStore


class SystemMonitor:
    """Composes CPU/RAPL spec delta sampling, rate meters, and GPU process caching."""

    def __init__(self, *, prime_cpu: bool = True, settings: SettingsStore | None = None) -> None:
        self._specs_reader = SystemSpecsReader()
        self._gpu_cache = GpuProcessMemoryCache(settings=settings)
        self._cpu_lock = threading.Lock()
        self._disk_rates = RateMeter()
        self._network_rates = RateMeter()
        self._process = psutil.Process()
        if prime_cpu:
            # First CPU reads return 0 as baseline; priming makes the UI's first sample real.
            psutil.cpu_percent(percpu=True)
            self._process.cpu_percent()

    def specs(self) -> SystemSpecs:
        return self._specs_reader.read()

    def gpu_memory_by_process(self) -> list[GpuProcessMemory] | None:
        return self._gpu_cache.gpu_memory_by_process()

    def performance(self) -> SystemPerformance:
        specs = self.specs()
        gpu = gpu_details() if specs.gpu_available else GpuDetails()
        clock, clock_live = _cpu_clock()
        swap_total, swap_used = _swap()
        disk_read, disk_write = self._disk_rates.read(_disk_bytes())
        received, sent = self._network_rates.read(_network_bytes())
        process_cpu, process_memory, process_threads, process_age = read_process_figures(
            self._process, self._cpu_lock
        )
        return SystemPerformance(
            os_name=_os_name(),
            architecture=platform.machine(),
            uptime_seconds=_uptime_seconds(),
            cpu_name=specs.cpu_name,
            cpu_cores=psutil.cpu_count(logical=False),
            cpu_threads=psutil.cpu_count() or specs.cpu_cores,
            cpu_clock_mhz=clock,
            cpu_clock_is_live=clock_live,
            cpu_load_percent=specs.cpu_load_percent,
            cpu_core_load_percents=_core_loads(self._cpu_lock),
            cpu_temperature_celsius=specs.cpu_temperature_celsius,
            cpu_power_watts=specs.cpu_power_watts,
            memory_total_bytes=specs.memory_total_bytes,
            memory_used_bytes=specs.memory_used_bytes,
            swap_total_bytes=swap_total,
            swap_used_bytes=swap_used,
            gpu_available=specs.gpu_available,
            gpu_name=specs.gpu_name,
            gpu_driver=gpu.driver,
            gpu_memory_bytes=specs.gpu_memory_bytes,
            gpu_memory_used_bytes=specs.gpu_memory_used_bytes,
            gpu_load_percent=specs.gpu_load_percent,
            gpu_temperature_celsius=specs.gpu_temperature_celsius,
            gpu_power_watts=specs.gpu_power_watts,
            gpu_power_limit_watts=specs.gpu_power_limit_watts,
            gpu_clock_mhz=gpu.clock_mhz,
            gpu_max_clock_mhz=gpu.max_clock_mhz,
            gpu_memory_clock_mhz=gpu.memory_clock_mhz,
            gpu_pcie_generation=gpu.pcie_generation,
            gpu_pcie_width=gpu.pcie_width,
            gpu_processes=self.gpu_memory_by_process() if specs.gpu_available else None,
            disk_read_bytes_per_second=disk_read,
            disk_write_bytes_per_second=disk_write,
            network_received_bytes_per_second=received,
            network_sent_bytes_per_second=sent,
            process_cpu_percent=process_cpu,
            process_memory_bytes=process_memory,
            process_threads=process_threads,
            process_uptime_seconds=process_age,
            disks=disk_usage(),
        )
