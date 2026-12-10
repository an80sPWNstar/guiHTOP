import QtQuick
import QtQuick.Controls.Basic
import GuiHTop
import QtQuick.Layouts
import "qrc:/guihtop/process-rows.js" as ProcessRows
import "qrc:/guihtop/dash-format.js" as Format

DashboardCard {
    id: panel
    required property var sample
    required property string hostName
    required property var actionController
    property int selectedPid: -1
    property string confirmMode: ""
    property string actionMessage: ""
    property var pendingAction: null
    property int actionRequest: 0
    property string sortColumn: "cpu"
    property bool ascending: false
    property bool tree: true
    property bool threads: false
    readonly property var columns: [
        ["pid", "PID", 62], ["user", "USER", 100], ["cpu", "CPU%", 54],
        ["mem", "MEM%", 54], ["rss", "RSS", 63], ["state", "STATE", 57],
        ["time", "TIME", 69], ["command", "COMMAND", -1]
    ]
    readonly property var rows: ProcessRows.buildRows(sample?.processes ?? [], {
        filterText: filter.text, tree: tree, sort: { col: sortColumn, asc: ascending }
    })
    readonly property var selectedProcess: sample?.processes?.find(process => process.pid === selectedPid)

    onHostNameChanged: selectProcess(-1)
    onSampleChanged: {
        if (selectedPid !== -1 && !sample?.processes?.some(process => process.pid === selectedPid)) {
            selectedPid = -1
            confirmMode = ""
        }
    }

    function selectProcess(pid) {
        selectedPid = pid
        confirmMode = ""
        actionMessage = ""
        pendingAction = null
    }

    function submitAction(operation, delta) {
        if (!selectedProcess || pendingAction)
            return
        const pid = selectedProcess.pid
        const nice = Math.max(-20, Math.min(19, (selectedProcess.nice ?? 0) + delta))
        const renice = operation === "renice"
        confirmMode = ""
        actionMessage = renice ? `renicing PID ${pid} to ${nice}…` : `sending ${operation} to ${pid}…`
        pendingAction = {
            label: renice ? "renice" : "kill",
            success: renice ? `renice ${pid} → ${nice}` : `sent ${operation} to ${pid}`
        }
        actionRequest += 1
        actionController.runProcessAction(actionRequest, hostName, pid, operation, nice)
    }

    Connections {
        target: panel.actionController
        function onProcessActionFinished(request, error) {
            if (request !== panel.actionRequest || !panel.pendingAction)
                return
            const action = panel.pendingAction
            panel.actionMessage = error ? `${action.label} failed: ${error}` : action.success
            panel.pendingAction = null
        }
    }

    component TableLabel: Label {
        color: "#a6adb8"
        font.family: Theme.mono
        font.pixelSize: 11
        verticalAlignment: Text.AlignVCenter
        elide: Text.ElideRight
        textFormat: Text.PlainText
    }

    component ToolButton: Button {
        id: control
        property color accent: checked ? "#4c9aff" : "#909297"
        property color outline: checked ? "#32537f" : "#272b33"
        font.family: Theme.mono
        font.pixelSize: 11
        horizontalPadding: 9
        verticalPadding: 4
        contentItem: Label {
            text: control.text
            font: control.font
            color: control.accent
            opacity: control.enabled ? 1 : 0.35
        }
        background: Rectangle {
            color: control.checked ? "#152337" : "#0b0f15"
            border.color: control.outline
            opacity: control.enabled ? 1 : 0.35
            radius: 4
        }
    }

    Label {
        text: "PROCESSES · " + (panel.sample?.procStats?.total ?? 0)
            + " TOTAL · " + (panel.sample?.procStats?.running ?? 0) + " RUNNING"
        color: "#909297"
        font.pixelSize: 11
        font.bold: true
        font.letterSpacing: 2
    }

    GridLayout {
        id: toolbar
        Layout.fillWidth: true
        columns: width >= filters.implicitWidth + actions.implicitWidth + columnSpacing ? 2 : 1
        columnSpacing: 10
        rowSpacing: 6

        RowLayout {
            id: filters
            spacing: 6
            TextField {
                id: filter
                placeholderText: "filter processes…"
                placeholderTextColor: "#595d65"
                color: "#ebebec"
                font.family: Theme.mono
                font.pixelSize: 11
                Layout.preferredWidth: 240
                Layout.minimumWidth: 100
                leftPadding: 8
                rightPadding: 8
                topPadding: 4
                bottomPadding: 4
                background: Rectangle {
                    color: "#0b0f15"
                    border.color: filter.activeFocus ? "#4c9aff" : "#272b33"
                    radius: 4
                }
            }
            ToolButton { text: "⌥ Tree"; checkable: true; checked: panel.tree; onToggled: panel.tree = checked }
            ToolButton { text: "Threads"; checkable: true; checked: panel.threads; onToggled: panel.threads = checked }
        }

        RowLayout {
            id: actions
            Layout.fillWidth: true
            spacing: 6
            TableLabel {
                Layout.fillWidth: true
                text: panel.actionMessage || (panel.selectedProcess
                    ? `PID ${panel.selectedPid} (${panel.selectedProcess.name || panel.selectedProcess.command || ""}) selected →`
                    : "no PID selected")
                color: "#595d65"
                horizontalAlignment: Text.AlignRight
                ToolTip.visible: hover.hovered && truncated
                ToolTip.text: text
                HoverHandler { id: hover }
            }
            ToolButton {
                text: "renice"; accent: "#ffc857"; outline: "#66502c"
                visible: panel.confirmMode === ""
                enabled: !!panel.selectedProcess && !panel.pendingAction
                onClicked: panel.confirmMode = "renice"
            }
            ToolButton {
                text: "kill…"; accent: "#ff4757"; outline: "#66303a"
                visible: panel.confirmMode === ""
                enabled: !!panel.selectedProcess && !panel.pendingAction
                onClicked: panel.confirmMode = "kill"
            }
            ToolButton {
                text: "-5"; accent: "#ffc857"; outline: "#66502c"
                visible: panel.confirmMode === "renice"
                onClicked: panel.submitAction("renice", -5)
            }
            ToolButton {
                text: "+5"; accent: "#ffc857"; outline: "#66502c"
                visible: panel.confirmMode === "renice"
                onClicked: panel.submitAction("renice", 5)
            }
            ToolButton {
                text: "SIGTERM"; accent: "#ff4757"; outline: "#66303a"
                visible: panel.confirmMode === "kill"
                onClicked: panel.submitAction("SIGTERM", 0)
            }
            ToolButton {
                text: "SIGKILL"; accent: "#ff4757"; outline: "#66303a"
                visible: panel.confirmMode === "kill"
                onClicked: panel.submitAction("SIGKILL", 0)
            }
            ToolButton {
                text: "cancel"
                visible: panel.confirmMode !== ""
                onClicked: panel.confirmMode = ""
            }
        }
    }

    RowLayout {
        Layout.fillWidth: true
        spacing: 0
        Repeater {
            model: panel.columns
            TableLabel {
                required property var modelData
                Layout.preferredHeight: 24
                Layout.preferredWidth: modelData[2]
                Layout.fillWidth: modelData[2] < 0
                text: modelData[1] + (panel.sortColumn === modelData[0] ? (panel.ascending ? " ▲" : " ▼") : "")
                color: panel.sortColumn === modelData[0] ? "#4c9aff" : "#909297"
                font.bold: true
                TapHandler {
                    onTapped: {
                        if (panel.sortColumn === parent.modelData[0])
                            panel.ascending = !panel.ascending
                        else {
                            panel.ascending = false
                            panel.sortColumn = parent.modelData[0]
                        }
                    }
                }
            }
        }
    }

    ListView {
        id: table
        Layout.fillWidth: true
        Layout.preferredHeight: Math.min(count, 18) * 23
        clip: true
        model: panel.rows
        boundsBehavior: Flickable.StopAtBounds
        ScrollBar.vertical: ScrollBar {}
        delegate: Rectangle {
            id: row
            required property var modelData
            required property int index
            readonly property var process: modelData.process
            readonly property real cpu: process.cpuPercent ?? 0
            width: table.width
            height: 23
            color: panel.selectedPid === process.pid ? "#172c45" : index % 2 === 0 ? "#11161f" : "#0d1119"
            RowLayout {
                anchors.fill: parent
                spacing: 0
                opacity: row.modelData.ctx ? 0.5 : 1
                Repeater {
                    model: [
                        String(row.process.pid), row.process.user ?? "", row.cpu.toFixed(1),
                        (row.process.memPercent ?? 0).toFixed(1), Format.fmtBytes(row.process.rss ?? row.process.memBytes ?? 0),
                        row.process.state || "?", row.process.elapsedSecs == null ? "—" : Format.fmtClock(row.process.elapsedSecs),
                        row.modelData.prefix + (row.process.name || row.process.command || "") + " " + (row.process.args || "")
                    ]
                    TableLabel {
                        required property string modelData
                        required property int index
                        Layout.preferredWidth: panel.columns[index][2]
                        Layout.fillWidth: index === panel.columns.length - 1
                        text: modelData
                        color: {
                            if (index === 2 && row.cpu > 50)
                                return row.cpu > 100 ? "#ff4757" : "#ffc857"
                            if (index === 5)
                                return ({ R: "#00d4aa", D: "#ffc857", Z: "#ff4757", T: "#4c9aff" })[text] ?? "#909297"
                            return "#a6adb8"
                        }
                    }
                }
            }
            TapHandler { onTapped: panel.selectProcess(row.process.pid) }
        }
    }
}
