#!/bin/bash

# Laravel Server Manager (WSL - Safe Version)
# Save this as: ~/laravel-server.sh
# Make executable: chmod +x ~/laravel-server.sh

# ===== CONFIGURATION =====
PROJECT_PATH="/home/ahmad_lesmana/projects/rkp-project/"
PORT=8000
LOG_FILE="$HOME/laravel-server.log"
PID_FILE="$HOME/.laravel-server.pid"
QUEUE_PID_FILE="$HOME/.laravel-queue.pid"
REGISTRY_URL="https://server-dsdm-ipb.vercel.app/api/update"
REGISTRY_SECRET="ipb-dsdm-2026"
REGISTRY_NAME="gaji-management-server"

# ===== COLORS =====
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

# ===== FUNCTIONS =====

get_wsl_ip() {
    hostname -I | awk '{print $1}'
}

get_windows_ip() {
    # Safer method to get Windows IP
    local win_ip=$(powershell.exe -NoProfile -Command "(Get-NetIPAddress -AddressFamily IPv4 -InterfaceAlias 'Ethernet*','Wi-Fi*' | Select-Object -First 1).IPAddress" 2>/dev/null | tr -d '\r\n')
    if [ -z "$win_ip" ]; then
        win_ip="<check-manually>"
    fi
    echo "$win_ip"
}

setup_port_forward() {
    local wsl_ip=$1
    echo -e "${YELLOW}⚙ Checking port forwarding...${NC}"
    
    # Check if port forwarding already exists and working
    local check=$(powershell.exe -NoProfile -Command "netsh interface portproxy show all" 2>/dev/null | grep -c "$PORT.*$wsl_ip")
    
    if [ "$check" -gt 0 ]; then
        echo -e "${GREEN}✓ Port forwarding already configured${NC}"
        return 0
    fi
    
    # Try to setup (will likely fail without admin)
    local result=$(powershell.exe -NoProfile -Command "netsh interface portproxy add v4tov4 listenport=$PORT listenaddress=0.0.0.0 connectport=$PORT connectaddress=$wsl_ip" 2>&1)
    
    # Check again if it worked
    check=$(powershell.exe -NoProfile -Command "netsh interface portproxy show all" 2>/dev/null | grep -c "$PORT.*$wsl_ip")
    
    if [ "$check" -gt 0 ]; then
        echo -e "${GREEN}✓ Port forwarding configured${NC}"
        return 0
    else
        echo -e "${RED}✗ Port forwarding -> Jalankan ini di CMD (as Admin):${NC}"
        echo -e "${RED}>> netsh interface portproxy add v4tov4 listenport=$PORT listenaddress=0.0.0.0 connectport=$PORT connectaddress=$wsl_ip${NC}"
        echo ""
        return 1
    fi
}

remove_port_forward() {
    echo -e "${YELLOW}⚙ Removing port forwarding...${NC}"
    powershell.exe -NoProfile -Command "netsh interface portproxy delete v4tov4 listenport=$PORT listenaddress=0.0.0.0" 2>/dev/null
    echo -e "${GREEN}✓ Port forwarding removed${NC}"
}

check_project_path() {
    if [ ! -d "$PROJECT_PATH" ]; then
        echo -e "${RED}✗ Error: Project path not found!${NC}"
        echo -e "Current path: ${YELLOW}$PROJECT_PATH${NC}"
        echo -e ""
        echo -e "Please edit the script and set correct PROJECT_PATH:"
        echo -e "  nano ~/laravel-server.sh"
        echo -e ""
        return 1
    fi
    
    if [ ! -f "$PROJECT_PATH/artisan" ]; then
        echo -e "${RED}✗ Error: artisan file not found in project!${NC}"
        echo -e "Path: ${YELLOW}$PROJECT_PATH${NC}"
        return 1
    fi
    
    return 0
}

start_server() {
    echo -e "${BLUE}================================${NC}"
    echo -e "${BLUE}  Starting Laravel Server${NC}"
    echo -e "${BLUE}================================${NC}"
    echo ""
    
    # Check if already running
    if is_running; then
        echo -e "${YELLOW}⚠ Server already running!${NC}"
        show_status
        return
    fi
    
    # Check project path
    if ! check_project_path; then
        return 1
    fi
    
    # Get WSL IP
    WSL_IP=$(get_wsl_ip)
    echo -e "${BLUE}ℹ WSL IP: ${GREEN}$WSL_IP${NC}"
    
    # Change to project directory
    cd "$PROJECT_PATH" || {
        echo -e "${RED}✗ Cannot change to project directory${NC}"
        return 1
    }
    
    # Setup port forwarding (non-blocking)
    setup_port_forward "$WSL_IP"
    echo ""
    
    # Clear old log
    > "$LOG_FILE"
    
    # Start Octane
    echo -e "${YELLOW}⚙ Starting Octane...${NC}"
    setsid php artisan octane:start --host=0.0.0.0 --port=$PORT > "$LOG_FILE" 2>&1 &
    disown
    local octane_pid=$!
    echo $octane_pid > "$PID_FILE"
    
    # Wait a bit and check if it started
    sleep 3
    
    if ! ps -p $octane_pid > /dev/null 2>&1; then
        echo -e "${RED}✗ Failed to start Octane${NC}"
        echo -e "${YELLOW}Check logs: tail -f $LOG_FILE${NC}"
        return 1
    fi
    
    echo -e "${GREEN}✓ Octane started (PID: $octane_pid)${NC}"
    
    # Start Queue Worker
    echo -e "${YELLOW}⚙ Starting Queue Worker...${NC}"
    nohup php artisan queue:work --daemon >> "$LOG_FILE" 2>&1 &
    local queue_pid=$!
    echo $queue_pid > "$QUEUE_PID_FILE"
    
    sleep 1
    
    if ps -p $queue_pid > /dev/null 2>&1; then
        echo -e "${GREEN}✓ Queue Worker started (PID: $queue_pid)${NC}"
    else
        echo -e "${YELLOW}⚠ Queue Worker might have failed${NC}"
    fi
    
    echo ""
    echo -e "${GREEN}✓✓✓ Server started successfully! ✓✓✓${NC}"
    echo ""
    echo -e "${BLUE}Access your app at:${NC}"
    echo -e "  ${GREEN}http://$WSL_IP:$PORT${NC} (from WSL/Windows)"
    
  # Push IP to registry
WIN_IP_FOR_REGISTRY=$(get_windows_ip)
if [ "$WIN_IP_FOR_REGISTRY" != "<check-manually>" ]; then
    push_ip_to_registry "$WIN_IP_FOR_REGISTRY"
else
    push_ip_to_registry "$WSL_IP"
fi
    
    echo ""
    echo -e "${YELLOW}Logs: tail -f $LOG_FILE${NC}"
    echo ""
}

stop_server() {
    echo -e "${RED}Stopping Laravel Server...${NC}"
    
    if ! is_running; then
        echo -e "${YELLOW}Server is not running${NC}"
        return
    fi
    
    # Stop Octane
    if [ -f "$PID_FILE" ]; then
        local pid=$(cat "$PID_FILE")
        if ps -p "$pid" > /dev/null 2>&1; then
            kill "$pid" 2>/dev/null
            echo -e "✓ Stopped Octane (PID: $pid)"
        fi
        rm "$PID_FILE"
    fi
    
    # Stop Queue Worker
    if [ -f "$QUEUE_PID_FILE" ]; then
        local qpid=$(cat "$QUEUE_PID_FILE")
        if ps -p "$qpid" > /dev/null 2>&1; then
            kill "$qpid" 2>/dev/null
            echo -e "✓ Stopped Queue Worker (PID: $qpid)"
        fi
        rm "$QUEUE_PID_FILE"
    fi
    
    # Force kill any remaining processes
    pkill -f "octane:start" 2>/dev/null
    pkill -f "queue:work" 2>/dev/null
    
    # Remove port forwarding
    remove_port_forward
    
    echo -e "${GREEN}✓ Server stopped${NC}"
}

restart_server() {
    echo -e "${YELLOW}Restarting server...${NC}"
    stop_server
    sleep 2
    start_server
}

is_running() {
    # Cek port aktif, lebih reliable dari PID file
    if ss -tlnp 2>/dev/null | grep -q ":$PORT "; then
        return 0
    fi
    # Fallback ke PID file
    if [ ! -f "$PID_FILE" ]; then
        return 1
    fi
    local pid=$(cat "$PID_FILE")
    ps -p "$pid" > /dev/null 2>&1
    return $?
}

show_status() {
    echo ""
    echo -e "${BLUE}==================================${NC}"
    echo -e "${BLUE}      Laravel Server Status${NC}"
    echo -e "${BLUE}==================================${NC}"
    echo ""
    
    if is_running; then
        echo -e "Status: ${GREEN}● RUNNING${NC}"
        
        local pid=$(cat "$PID_FILE" 2>/dev/null)
        echo -e "Octane PID: ${GREEN}$pid${NC}"
        
        if [ -f "$QUEUE_PID_FILE" ]; then
            local qpid=$(cat "$QUEUE_PID_FILE" 2>/dev/null)
            if ps -p "$qpid" > /dev/null 2>&1; then
                echo -e "Queue PID: ${GREEN}$qpid${NC}"
            else
                echo -e "Queue PID: ${RED}Not running${NC}"
            fi
        fi
        
        echo ""
        WSL_IP=$(get_wsl_ip)
        WIN_IP=$(get_windows_ip)
        
        echo -e "WSL IP:     ${GREEN}$WSL_IP${NC}"
        echo -e "Windows IP: ${GREEN}$WIN_IP${NC}"
        echo -e "Port:       ${GREEN}$PORT${NC}"
        echo ""
        echo -e "${BLUE}URLs:${NC}"
        echo -e "  • http://$WSL_IP:$PORT"
        if [ "$WIN_IP" != "<check-manually>" ]; then
            echo -e "  • http://$WIN_IP:$PORT"
        fi
    else
        echo -e "Status: ${RED}● STOPPED${NC}"
    fi
    
    echo ""
}

show_logs() {
    if [ -f "$LOG_FILE" ]; then
        echo -e "${YELLOW}Showing logs (Ctrl+C to exit)...${NC}"
        echo ""
        tail -f "$LOG_FILE"
    else
        echo -e "${YELLOW}No log file found${NC}"
    fi
}

show_help() {
    echo -e "${BLUE}Laravel Server Manager${NC}"
    echo ""
    echo "Usage: $0 [command]"
    echo ""
    echo "Commands:"
    echo "  start    - Start the server"
    echo "  stop     - Stop the server"
    echo "  restart  - Restart the server"
    echo "  status   - Show server status"
    echo "  logs     - Show server logs"
    echo "  help     - Show this help"
    echo ""
}

push_ip_to_registry() {
    local ip=$1
    echo -e "${YELLOW}⚙ Pushing IP to registry...${NC}"
    
    local response=$(curl -s -X POST "$REGISTRY_URL" \
        -H "Content-Type: application/json" \
        -d "{\"ip\": \"$ip\", \"port\": $PORT, \"secret\": \"$REGISTRY_SECRET\", \"name\": \"$REGISTRY_NAME\"}")
    
    if echo "$response" | grep -q '"ok":true'; then
        echo -e "${GREEN}✓ IP registered: $ip:$PORT${NC}"
        echo -e "${GREEN}✓ Access Public URL: https://server-dsdm-ipb.vercel.app"
    else
        echo -e "${YELLOW}⚠ Failed to push IP: $response${NC}"
    fi
}

# ===== MAIN =====

case "${1:-status}" in
    start)
        start_server
        ;;
    stop)
        stop_server
        ;;
    restart)
        restart_server
        ;;
    status)
        show_status
        ;;
    logs)
        show_logs
        ;;
    help|--help|-h)
        show_help
        ;;
    *)
        echo -e "${RED}Unknown command: $1${NC}"
        echo ""
        show_help
        exit 1
        ;;
esac