export LC_ALL=C
test -r /proc/stat && test -r /proc/meminfo || exit 1

# Keep the lock on child processes too, including a probe stuck in the GPU driver.
if test -n "${1:-}" && command -v flock >/dev/null 2>&1; then
    exec 9>>"/tmp/guihtop-$1-$(id -u).lock"
    flock -n 9 || { printf '@@%s BUSY\n' "$2"; exit 75; }
fi

cpu_temperatures() {
    for monitor in /sys/class/hwmon/hwmon*; do
        test -r "$monitor/name" && read -r driver < "$monitor/name" || continue
        case "$driver" in
            coretemp|k10temp|zenpower) ;;
            *) continue ;;
        esac
        control=
        has_die=
        for sensor in "$monitor"/temp*_label; do
            test -r "$sensor" && read -r label < "$sensor" || continue
            input=${sensor%_label}_input
            test -r "$input" && read -r value < "$input" || continue
            case "$label" in
                'Package id '*) printf '%s\n' "$value" ;;
                Tdie) printf '%s\n' "$value"; has_die=yes ;;
                Tctl) control=$value ;;
            esac
        done
        if test -z "$has_die" && test -n "$control"; then
            printf '%s\n' "$control"
        fi
    done
    for zone in /sys/class/thermal/thermal_zone*; do
        test -r "$zone/type" && read -r kind < "$zone/type" || continue
        case "$kind" in
            x86_pkg_temp|cpu-thermal|cpu_thermal|cpu[0-9]-thermal|cpu[0-9]_thermal)
                if test -r "$zone/temp" && read -r value < "$zone/temp"; then
                    printf '%s\n' "$value"
                fi
                ;;
        esac
    done
}

# SSH requests arrive between samples. Run only the fixed operations below.
process_requests() {
    while IFS=' ' read -r operation pid argument; do
        test "$operation" = sample && return 0
        status=0
        message=$(
            case "$pid" in ''|0|*[!0-9]*) echo 'Invalid PID'; exit 2 ;; esac
            case "$operation:$argument" in
                kill:-TERM|kill:-KILL) timeout -k 1 8 kill "$argument" "$pid" ;;
                renice:*) timeout -k 1 8 renice -n "$argument" -p "$pid" ;;
                *) echo 'Invalid process action'; exit 2 ;;
            esac 2>&1
        ) || status=$?
        summary=$(printf '%.4096s' "$message" | tr '\r\n' '  ')
        printf '@@%s ACTION %s %s\n' "$1" "$status" "$summary" || return 1
    done
    return 1
}

cpu_info=$(awk -F ': *' '
    /^model name/ && !length(model) { model = $2 }
    /^cpu cores[[:space:]]*:/ && $2 ~ /^[0-9]+/ { cores = $2 + 0 }
    END { print model; print cores + 0 }
' /proc/cpuinfo)
os_name=$(sed -n 's/^PRETTY_NAME=//p' /etc/os-release 2>/dev/null | head -n 1)
kernel=$(uname -r)
arch=$(uname -m)
addresses=$(hostname -I 2>/dev/null)

while :; do
    printf '@@%s B\n' "$2" || exit 0
    printf '%s\n' '===STAT===' || exit 0
    cat /proc/stat
    printf '%s\n' '===MEM==='
    cat /proc/meminfo
    printf '%s\n' '===LOAD==='
    cat /proc/loadavg
    printf '%s\n' '===UPTIME==='
    cat /proc/uptime
    printf '%s\n' '===HOSTINFO===' "$os_name" "$kernel" "$arch" "$addresses"
    printf '%s\n' '===CPU==='
    printf '%s\n' "$cpu_info"
    printf '%s\n' '===CPU_KHZ==='
    for policy in /sys/devices/system/cpu/cpufreq/policy*; do
        if test -r "$policy/scaling_cur_freq" && read -r frequency < "$policy/scaling_cur_freq"; then
            printf '%s\n' "$frequency"
            break
        fi
    done
    printf '%s\n' '===CPU_MHZ==='
    awk -F ': *' '/^cpu MHz[[:space:]]*:/ {print $2; exit}' /proc/cpuinfo
    printf '%s\n' '===CPU_TEMP==='
    cpu_temperatures
    printf '%s\n' '===DISK==='
    while read -r major minor device counters; do
        if test -d "/sys/block/$device"; then
            printf '%s %s %s %s\n' "$major" "$minor" "$device" "$counters"
        fi
    done < /proc/diskstats
    printf '%s\n' '===DF==='
    df -l -B1 -P 2>/dev/null
    printf '%s\n' '===NET==='
    cat /proc/net/dev
    if test "${3:-}" != local-nvml && command -v nvidia-smi >/dev/null 2>&1; then
        printf '%s\n' '===GPU==='
        nvidia-smi --query-gpu=uuid,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit --format=csv,noheader,nounits 2>/dev/null
    fi
    printf '%s\n' '===PROC==='
    ps -eo pid=,ppid=,user:32=,pcpu=,pmem=,rss=,stat=,pri=,ni=,vsz=,etimes=,nlwp=,args= --sort=-pcpu 2>/dev/null |
        awk 'NF >= 12 {
            ++total
            if ($7 ~ /^R/) ++running
            if (total <= 300) print
        }
        END { print "===PROCCOUNT==="; print total + 0; print running + 0 }'
    printf '@@%s Z\n' "$2" || exit 0
    if test -z "${1:-}"; then
        sleep 1 9>&-
    else
        process_requests "$2" || exit 0
    fi
done
